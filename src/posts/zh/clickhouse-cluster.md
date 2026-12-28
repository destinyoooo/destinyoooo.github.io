---
title: ClickHouse 的分片与副本
description: 用两分片、两副本的例子，解释为什么四台机器上的行数不能直接相加。
date: 2026-12-06
tag: ClickHouse
---

> 示例文章 · 从一张事件表读懂集群拓扑。

事件表里有 100 万条记录，四个节点各有 50 万条。监控把它们加起来显示 200 万条。要解释多出来的 100 万条，先看节点之间的关系。

## 看清数据分布

假设两个分片各保存一半事件，每个分片又有两个同步完成的副本。第一个分片的两个节点都保存同一批 50 万条事件，第二个分片的两个节点保存另外 50 万条。

在这个例子中，一次全表统计从每个分片各读一个完整副本，就能覆盖全部事件。统计磁盘占用时，四个节点的实际存储都需要算进去。

## 检查集群配置

在任一节点查询 `system.clusters`。把下面的 `analytics` 替换成要查看的集群名。

```sql
SELECT shard_num, replica_num, host_name
FROM system.clusters
WHERE cluster = 'analytics'
ORDER BY shard_num, replica_num;
```

先按 `shard_num` 分组，再看组内的 `replica_num`。这份结果反映当前节点看到的配置，无法单独证明各副本已经同步。[系统表文档](https://clickhouse.com/docs/reference/system-tables/clusters)列出了更多可用字段。

## 选对统计口径

核对业务行数时，先确认查询使用的分布式表指向哪些本地表。核对副本时，再对同一分片的各个副本分别比较相同时间窗口内的数据。遇到差异，先检查复制进度和写入路径。

继续阅读 [Distributed 表引擎](https://clickhouse.com/docs/engines/table-engines/special/distributed)，或查看 [ClickHouse 集群示例](https://github.com/destinyoooo/docker-compose-clickhouse)。
