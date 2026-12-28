---
title: Kafka 积压为零，ClickHouse 为什么还会少一条日志？
description: 消费进度可能先于写库成功。用同一条日志复现漏写和重放，说明怎样核对消费组的提交位置与目标表里的记录。
date: 2026-12-28
published: 2026-12-28T16:22:15+08:00
tag: [Kafka, ClickHouse, Go]
---

> **消费组可能在日志写入 ClickHouse 之前就提交了进度。** 此时进程一旦崩溃，重启后就可能跳过这条日志。即使 Kafka 显示积压为零，也不能据此确认每条日志都已入库。

假设你在排查一条搜不到的访问日志。采集器把日志发给 Kafka，一个 Go 消费者从 Kafka 读取消息，再写入 ClickHouse，查询页面从这张表取数据。为了方便核对，先假设没有过滤、拆分或聚合，每条消息都应该写成一行。

消费者要跟两个系统打交道。向 Kafka 提交进度，决定了同组消费者重启后从哪里接着读。向 ClickHouse 同步写入并收到成功响应，才能确认这行数据已被目标表接收。两次操作彼此独立，进程在中间退出，就可能留下两份对不上的记录。

我在本地用两个消费组独立读取同一批 44 条消息。最后两组的积压都是零，一组写了 43 行，另一组却写了 45 行。少的和多的恰好是同一条日志。

## 先读懂消费组的进度

Kafka 在每个分区内给消息分配一个位置，叫作 offset。实验只用一个分区，先连续写入 43 条普通消息，从 0 排到 42。第 44 条留到消费者重启前再写。

每个消费组在这个分区都有自己的[已提交位置](https://kafka.apache.org/39/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html)。以 offset 42 的消息为例，[kafka-go 构造提交记录](https://github.com/segmentio/kafka-go/blob/v0.4.35/commit.go#L13-L21)时会把 42 加一。提交 43 的意思是下次按该组进度恢复时，从 43 开始读。

消费组工具把积压显示为 `LAG`。在这个例子里，分区末尾位置是 43，减去已提交位置 43，得到的就是 0。这个计算完全用不到 ClickHouse 的写入结果。

## 两个退出时机

实验使用 Kafka 3.9.1、`kafka-go v0.4.35` 和 ClickHouse 25.8.33.6。两个组各有一个消费者。`early` 组先提交进度，`late` 组先写库。两组共用一张实验表，用 `scenario` 列区分组名，用 `src_partition` 和 `src_offset` 找回原消息。

```sql
CREATE TABLE events_lab (
    scenario String,
    src_partition Int32,
    src_offset Int64
)
ENGINE = MergeTree
ORDER BY (scenario, src_partition, src_offset)
```

实验直接写本地表，使用同步插入，显式设置 `async_insert=0` 和 `insert_deduplicate=0`，让每次重放都能被数出来。两个 Reader 都指定了各自的 `GroupID`，并设置 `CommitInterval: 0`。前 42 条消息都按写入成功后再提交的顺序处理。

到 offset 42 时，分别让两个进程在以下位置直接退出，跳过正常关闭流程。

**early 组先提交。** 调用 `ReadMessage`，拿到消息后立刻退出，尚未调用 ClickHouse。此时 broker 已记录 43，表中只有 0 到 41。即使再启动一次，消费组也会从 43 等新消息。

**late 组先写库。** 调用 `FetchMessage`，把 42 写入 ClickHouse，收到成功响应后，在调用 `CommitMessages` 之前退出。此时表里已经有 42，broker 记录的下一条仍是 42。

用 Kafka 自带的工具分别检查两个组。下面的命令在运行 Kafka 服务的实验容器内执行。在其他环境复测时，换成对应的脚本路径、服务地址和消费组名。

```shell
/opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
  --describe --group early
```

将组名换成 `late` 再查一次。只保留这次需要的列，第一次观察结果如下。

```text
GROUP  CURRENT-OFFSET  LOG-END-OFFSET  LAG
early              43              43    0
late               42              43    1
```

此时 lag 为 1 的组反而已经写齐了现有的 43 条消息。

## 核对 offset 42

再追加一条 offset 为 43 的消息，给两个组一个相同的终点。恢复消费后，两组都先写库再提交。早提交的组直接读到 43，晚提交的组先读到 42，然后才读到 43。

两组最终的已提交位置和分区末尾位置都是 44，lag 都是 0。再查 ClickHouse。

```sql
SELECT
    scenario,
    count() AS total,
    uniqExact(src_offset) AS offsets,
    countIf(src_offset = 42) AS copies_42
FROM events_lab
WHERE src_partition = 0
GROUP BY scenario
ORDER BY scenario
```

```text
scenario  total  offsets  copies_42
early        43       43          0
late         45       44          2
```

`copies_42` 直接回答了那条日志去了哪里。只核对总行数还会遇到另一种麻烦，如果同一批数据刚好漏了一条又重复了一条，总数仍然能对上。

这里的“漏写”只描述表里的结果。只要 Kafka 还保留消息，就有机会按原始位置单独补写。决定补写范围之前，先核对有哪些记录已经成功写入。

## 提交间隔为零的含义

看 [`Reader.ReadMessage` 的实现](https://github.com/segmentio/kafka-go/blob/v0.4.35/reader.go#L769-L795)，它先取消息，在消费组模式下调用 `CommitMessages`，最后才把消息交给业务代码。

`CommitInterval: 0` 的含义是同步提交。它让这次调用等待提交结果，却没有把提交时机移到业务写入之后。设成正数，提交会按间隔进行，仍然可能在内存里的批次写出之前完成。

在单线程串行消费的情况下，可以显式控制顺序。下面的 `write` 约定在目标表确认写入后才返回成功。

```go
func storeOne(ctx context.Context, r *kafka.Reader, write func(context.Context, kafka.Message) error) error {
	msg, err := r.FetchMessage(ctx)
	if err != nil {
		return err
	}
	if err := write(ctx, msg); err != nil {
		return err
	}
	return r.CommitMessages(ctx, msg)
}
```

这段代码有一个重要的调用约束。**一旦返回错误，调用方就停止本轮消费，不能跳过去继续提交同一分区后面的消息。** 可以保留原消息重试，或停止 Reader，排查后按已提交位置恢复。单独再调一次 `FetchMessage` 不保证取回刚才失败的消息。

这样调整以后，仍然存在 `late` 组遇到的重放窗口。特别是等待写入响应时连接断开，客户端可能连写入是否成功都无法判断。

## 并发时提交到哪里

假设同一个分区里，42 和 43 分属两个批次。43 先写完，42 还在重试。如果此时提交消息 43，恢复位置就会推进到 44，把 42 也越过去。[CommitMessages 的说明](https://github.com/segmentio/kafka-go/blob/v0.4.35/reader.go#L855-L867)明确提到了同一分区内最高 offset 的影响。

最容易验证的做法是分区之间并行，同一分区内按序写入。确实需要在分区内并行时，就按取到消息的顺序记录完成状态，只提交从队首开始全部成功的那一段。这里跟踪的是已取到的消息顺序，不能假设所有 Kafka offset 在数值上都连续。

最后还得约定两件事。

- **什么算写入成功？** 如果开启了 [ClickHouse 异步插入](https://clickhouse.com/docs/optimize/asynchronous-inserts)，`wait_for_async_insert=0` 时，成功响应可能只表示数据已进入内存缓冲区。
- **重放时如何认出同一条数据？** 一个来源、一条消息对应一行时，可以保留 topic、partition 和 offset。消息拆成多行时还要能区分行。保留标识方便核对，实际去重仍要结合表设计和[插入去重窗口](https://clickhouse.com/docs/guides/developer/deduplicating-inserts-on-retries)。

## 回到那条查不到的日志

如果有请求 ID，先用它找到原消息，记下消息所在的主题（topic）、分区和 offset。再查负责写库的消费组，确认该分区的已提交位置是否已经越过这条消息。最后用来源标识或请求 ID 直接查目标表，排除页面时间范围或筛选条件的影响。

如果进度已越过消息，表里却没有对应记录，就检查提交和写库的先后顺序、解析失败记录以及过滤规则。换成其他数据库时，这个排查顺序仍然适用。如果业务允许多条消息合并成一行，就要按业务键核对聚合结果，不能照搬实验里的行数比较。
