---
title: Go 的 Rows.Next() 每次都会请求数据库吗？
description: Rows.Next() 的调用次数不能用来推算网络往返次数。用 MySQL 和 ClickHouse 的实测结果，区分执行查询、读取连接和逐行取值。
date: 2026-11-10
published: 2026-12-28T16:22:15+08:00
tag: [Go, MySQL, ClickHouse]
---

> **不会每次都发请求。** `Rows.Next()` 让驱动准备下一行。本文测试的 MySQL 和 ClickHouse 驱动都能从已经收到的数据中取出多行。数据还没到时，`Next()` 也可能等待网络。

假设你在写一个导出接口，需要把一万条订单写入 CSV。应用调用一次 `db.QueryContext` 执行查询，拿到 `*sql.Rows`，再用 `for rows.Next()` 逐行读取订单。

如果应用和数据库之间往返一次要 2 毫秒，能把它乘以一万，算出光等网络就要 20 秒吗？这里容易混淆两种循环。

- **遍历已有结果。** 一条 SQL 返回一万行，循环中只调用 `Next` 和 `Scan`。第一行和第二行的数据可能一起到达。
- **在循环里另查数据。** 每读到一条订单，再用 `QueryRowContext` 查一次买家信息。一万条订单就会多执行一万次查询。

下面只看第一种情况。[Go 的驱动接口](https://pkg.go.dev/database/sql/driver#Rows)规定了怎样把下一行交给调用方，驱动可以自行决定何时读连接、一次读多少数据。

## 先数一数连接读写

为了只测取数过程，我把订单换成 0 到 9999 这一列整数，省去 CSV 写入。实验在本地隔离容器里进行，客户端用 Go 1.25.7，两边都走 `database/sql`。

我在 `net.Conn` 上给 `Read` 和 `Write` 各加了一个计数器。固定一条已完成握手的连接，从调用 `QueryContext` 前开始计数，到结果集遍历完并关闭时结束。连续查五次，逐次记录增量。

- **MySQL 8.4.13**，使用 `go-sql-driver/mysql v1.6.0` 的文本协议。五次查询的 `Read` 次数都是 22，`Write` 次数都是 1。
- **ClickHouse 25.8.33.6**，使用 `clickhouse-go/v2 v2.3.0` 的 Native 协议。五次查询的 `Read` 次数依次为 3、5、4、4、4，`Write` 次数都是 1。

每轮都读到了 10000 行，求和结果都是 49995000。**在这组实验里，`Next()` 成功了一万次，客户端只向连接写了一次。** 一次 `Read` 可能读到多个 TCP 包里的数据，读完一行也可能需要多次 `Read`。这些数字不能直接换算成网络往返次数，也不能用来比较两个数据库的快慢。

## Next 和 Scan 的分工

两边使用同一个遍历函数。

```go
func scanRows(ctx context.Context, conn *sql.Conn, query string) (int, uint64, error) {
	rows, err := conn.QueryContext(ctx, query)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()

	var count int
	var sum uint64
	for rows.Next() {
		var n uint64
		if err := rows.Scan(&n); err != nil {
			return 0, 0, err
		}
		count++
		sum += n
	}
	return count, sum, rows.Err()
}
```

在 [Go 1.25.7 的标准库实现](https://github.com/golang/go/blob/go1.25.7/src/database/sql/sql.go#L3052-L3085)里，`Next` 把一个 `[]driver.Value` 交给驱动，每一列占一个位置。驱动填好这一行，接下来 `Scan` 才会把各列的值转换并写入调用方提供的变量。上例中只有一列，目标类型是 `uint64`。

有个容易漏掉的错误路径。驱动在读第 9000 行时断开连接，`Next` 也会返回 `false`，循环体里的 `Scan` 根本没有机会报告这次错误。最后一次 [`rows.Err()`](https://pkg.go.dev/database/sql#Rows.Err) 能帮我们区分正常结束和中途失败。

## MySQL 的读缓冲

假设服务端正在返回一串很短的整数。驱动为了读第一行，向连接要了一批字节。恰好第二行、第三行的内容也跟着到了。应用下次调用 `Next` 时，驱动只要继续解析已经收到的字节。

顺着这个版本的源码可以找到三个位置。

1. [`textRows.Next`](https://github.com/go-sql-driver/mysql/blob/v1.6.0/rows.go#L213-L223) 调用 `readRow`，解析当前行。
2. [`readPacket`](https://github.com/go-sql-driver/mysql/blob/v1.6.0/packets.go#L28-L88) 先取 4 字节的协议包头，再按包头里的长度取包体。
3. [`buffer.readNext`](https://github.com/go-sql-driver/mysql/blob/v1.6.0/buffer.go#L116-L130) 先检查剩余字节。只有不够用时，才调用 `fill` 去读连接，必要时会连续读多次。

因此，连续几次 `Next` 可能都用不上网络。反过来，如果把那一列整数换成一段很长的文本，驱动为了凑齐一行，也可能要读多次连接。

## ClickHouse 的列块

想象一个已经解码的 Block，里面有两列，分别是编号 `[7, 8, 9]` 和城市 `[杭州, 北京, 成都]`。应用取第二行时，驱动从两列的相同位置各取一个值，得到 `8` 和 `北京`。

这条路径上有两个值得分开看的时刻。

**拿到结果集时**，[查询代码](https://github.com/ClickHouse/clickhouse-go/blob/v2.3.0/conn_query.go#L48-L85)先读取初始 Block，然后启动后台 goroutine 继续接收数据。初始 Block 可能只有列信息，第一次 `Next` 仍然可能等待。

**遍历结果集时**，[`rows.Next`](https://github.com/ClickHouse/clickhouse-go/blob/v2.3.0/clickhouse_rows.go#L38-L68) 在当前 Block 内推进下标，读完后再取下一块。[`stdRows.Next`](https://github.com/ClickHouse/clickhouse-go/blob/v2.3.0/clickhouse_std.go#L285-L314) 负责按这个下标从各列取值，交还给标准库。

如果下一块还没准备好，应用就会在换块的那次 `Next` 上等待。相反，假如应用处理第一块里的每一行都很慢，驱动可能早已把后面的块读完了。只统计 `Next` 的耗时，就会漏掉这部分和应用处理重叠的网络传输。

## 在自己的连接上复测

计数器只需要包装驱动拨号得到的连接。后台 goroutine 也可能读连接，所以计数用 `sync/atomic`。

```go
type countedConn struct {
	net.Conn
	reads  atomic.Int64
	writes atomic.Int64
}

func (c *countedConn) Read(p []byte) (int, error) {
	c.reads.Add(1)
	return c.Conn.Read(p)
}

func (c *countedConn) Write(p []byte) (int, error) {
	c.writes.Add(1)
	return c.Conn.Write(p)
}
```

MySQL 用 [`mysql.RegisterDialContext`](https://github.com/go-sql-driver/mysql/blob/v1.6.0/driver.go#L46-L57) 注册自定义网络名，并在 DSN 中选择这个网络。ClickHouse 使用 `clickhouse.OpenDB` 的 `Options.DialContext`。两个拨号函数都把建立好的 TCP 连接包装成 `&countedConn{Conn: c}` 再返回，同时保留这个指针以便读取计数。

用 `db.Conn(ctx)` 固定连接，先 `PingContext`，在 `scanRows` 调用前后分别读取两个计数器的 `Load()` 值并相减。MySQL 的测试查询如下。

```sql
WITH RECURSIVE seq(n) AS (
    SELECT 0
    UNION ALL
    SELECT n + 1 FROM seq WHERE n < 9999
)
SELECT /*+ SET_VAR(cte_max_recursion_depth=10000) */ n FROM seq
```

ClickHouse 用一条 `SELECT number FROM numbers(10000)` 就能生成同样的整数集合。

复测时可以保持一万行，把每行的内容换成长文本，并同步修改 `Scan` 的目标类型。观察行数不变时，连接读取次数如何变化。

回到导出接口。排查耗时，先数一次导出执行了多少条 SQL。如果每条订单都触发了额外查询，就先查买家信息的加载方式。如果只执行了一条 SQL，再分别测量拿到首行的时间、读取剩余行的时间和写 CSV 的时间。这样才知道慢在查询、取数，还是文件输出。
