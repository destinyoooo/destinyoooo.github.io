---
title: SQL 只用了 10 毫秒，Go 接口为什么等了 2 秒？
description: 用一个未关闭的结果集占住连接，再对照 Go 的 DB.Stats 和 MySQL 的 Performance Schema，找出慢查询日志里看不到的等待时间。
date: 2026-06-17
published: 2026-12-28T17:38:14+08:00
tag: [Go, MySQL]
---

> **这两秒几乎都花在等数据库连接上。** 在这次实验中，Go 从发起查询到读出结果用了 2014 毫秒，其中 2002 毫秒在连接池里排队。MySQL 收到语句后，只用了约 10 毫秒。

假设一个接口只查一次数据库。你在 `QueryRowContext` 前开始计时，`Scan` 返回后停表。日志里这段调用偶尔要两秒，去 MySQL 查同一条语句，执行时间却很短。该信哪边？

两边都可能量得很准。Go 开始计时时，调用方可能连连接都还没拿到。等到 MySQL 能给语句计时，前面的排队早就结束了。

## 让同一条 SQL 跑两次

在[关于 Rows.Next 的文章](/posts/go-rows-next/)里，我们数过读完一个结果集需要多少次网络读写。这次换个问题。在结果集关闭之前，下一条查询能不能用上这条连接？

我把连接池上限设为 1，用 `Ping` 预热连接，再跑两次 `SELECT SLEEP(0.010)`。让 MySQL 主动等大约 10 毫秒，可以省掉建表、准备数据和调整索引的步骤。

- **第一次直接查。** 池里有一条空闲连接。
- **第二次先占住连接。** 提前查两行数据，把返回的 `Rows` 放着不读。安排一个定时器在两秒后关闭它，随即发起和第一次相同的查询。

两次都从调用 `QueryRowContext` 前计时，到 `Scan` 返回为止。下面是第一轮实测，耗时单位均为毫秒，最后一列是次数。

```text
场景          Go 调用     池内等待    MySQL 执行    新增等待
直接查询        12.903        0.000       11.998          0
连接被占用    2014.040     2001.752       10.474          1
```

第二次查询，Go 这边扣掉排队时间还剩约 12.3 毫秒。这个差值仍然包含驱动处理、网络往返和读结果的耗时。表里 MySQL 执行的 10.474 毫秒来自服务端单独计时。

## 在本地复现连接等待

实验使用 Go 1.25.7、`go-sql-driver/mysql` v1.9.3 和 MySQL 8.4.13。只需要一个可连接的测试库。新建空目录，执行下面两条命令。

```bash
go mod init example.org/pooldemo
go get github.com/go-sql-driver/mysql@v1.9.3
```

将程序保存为 `main.go`。如果想同时核对服务端时间，先按下一节准备好 MySQL 的语句历史记录。

```go
package main

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"time"

	_ "github.com/go-sql-driver/mysql"
)

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func probe(db *sql.DB) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	before := db.Stats()
	start := time.Now()
	var result int
	err := db.QueryRowContext(ctx, "SELECT /* pool_probe */ SLEEP(0.010)").Scan(&result)
	elapsed := time.Since(start)
	after := db.Stats()
	must(err)
	fmt.Printf("elapsed=%v waits=%d wait=%v result=%d\n",
		elapsed, after.WaitCount-before.WaitCount,
		after.WaitDuration-before.WaitDuration, result)
}

func main() {
	db, err := sql.Open("mysql", os.Getenv("MYSQL_DSN"))
	must(err)
	defer db.Close()
	db.SetMaxOpenConns(1)
	must(db.Ping())

	probe(db)

	rows, err := db.Query("SELECT 1 UNION ALL SELECT 2")
	must(err)
	time.AfterFunc(2*time.Second, func() { must(rows.Close()) })
	probe(db)
}
```

把测试库的连接串放进环境变量 `MYSQL_DSN`，格式为 `用户:密码@tcp(主机:端口)/库名`，然后运行 `go run .`。两次输出中的 `result=0` 表示 MySQL 的 `SLEEP` 正常结束。

我把程序独立跑了三次。三次直接查询的 `wait` 都为零。占住连接后，三次都新增了 1 次等待，等待时间分别约为 2001.75、2001.49 和 2001.42 毫秒。这里人为设置了两秒的占用时间，具体尾数随调度而变化。

## 去 MySQL 核对执行时间

本次实验在独立的测试实例里提前启用了 [Performance Schema 的语句历史记录](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-statement-tables.html)。其中 `events_statements_history_long` 默认关闭。若你只想复现 Go 侧的排队，跳过这一步就可以。

在测试实例中，确认语句计时和父级消费者已开启后，用有权限的账号在运行 Go 程序前执行一次。

```sql
UPDATE performance_schema.setup_consumers
SET ENABLED = 'YES'
WHERE NAME = 'events_statements_history_long';
```

程序结束后，尽快从另一个连接查找带有 `pool_probe` 注释的语句。历史表容量有限，旧记录可能被覆盖。

```sql
SELECT THREAD_ID, EVENT_ID, ROUND(TIMER_WAIT / 1e9, 3) AS sql_ms
FROM performance_schema.events_statements_history_long
WHERE SQL_TEXT = 'SELECT /* pool_probe */ SLEEP(0.010)'
ORDER BY THREAD_ID, EVENT_ID;
```

同一轮的两条记录具有相同的 `THREAD_ID`。第一轮中，按 `EVENT_ID` 排序得到 11.998 和 10.474 毫秒。[`TIMER_WAIT` 的单位是皮秒](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-events-statements-current-table.html)，所以除以十亿得到毫秒。如果复用测试实例，实验后记得恢复原来的采集设置。

## 在真实接口里怎么判断

先看[连接池统计](https://pkg.go.dev/database/sql#DBStats)。`InUse`、`Idle` 表示采样时正在使用和空闲的连接数，`WaitCount`、`WaitDuration` 则是这个 `*sql.DB` 上累计的等待次数和等待时间。

上面的程序里，同一时刻只有一个查询在排队，前后两次采样的差值可以归到这次调用。**并发服务里不能直接把这个差值记在某个请求头上。** 同一秒内有十个请求各等了半秒，累计等待就可能增加五秒。排查时可以先看慢请求出现的时间段里，等待次数和时长是否同时上涨，再看使用中的连接数是否频繁达到上限。

如果确实有排队，接下来要找持有连接的代码。一个很容易忽略的例子是，在 `for rows.Next()` 里又通过同一个 `db` 发起查询。外层还没遍历完，内层已经在申请第二条连接。当池里只有一条连接，外层又要等内层返回才能继续时，双方就会一直等下去，直到有超时或其他退出条件。

在外层函数里写了 `defer rows.Close()` 也可能遇到这个问题，因为内层查询还在等，外层函数就没法返回。可以先读完需要的编号，检查 `rows.Err()`，关闭结果集，再批量查询关联数据。能用一条关联查询完成时，也可以省去第二次申请连接。

最后再考虑调整[连接池上限](https://go.dev/doc/database/manage-connections)。先算清楚一个请求会同时占几条连接、每条持有多久，以及所有服务副本共享多少数据库连接。否则，把池子从 1 改到 2 也许能让这个例子恢复正常，两个请求同时各占一条时，问题又会回来。
