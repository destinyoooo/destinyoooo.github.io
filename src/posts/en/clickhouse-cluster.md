---
title: Shards and replicas in ClickHouse
description: A two-shard example explains why summing the rows on four hosts can double the result.
date: 2026-12-06
tag: ClickHouse
---

> Sample article · Reading the topology of an events table.

An events table contains a million rows. Each of four hosts reports half a million. A dashboard adds those numbers and displays two million. Where did the extra million come from?

## Map the data

Suppose two shards hold equal shares of the events and each has two fully synchronized replicas. Both hosts in the first shard hold the same half million events. Both hosts in the second shard hold the other half.

For a logical count, reading one complete replica per shard covers all events in this example. For physical storage, all four hosts matter.

## Inspect the configuration

Query `system.clusters` on a host. Replace `analytics` with your cluster name.

```sql
SELECT shard_num, replica_num, host_name
FROM system.clusters
WHERE cluster = 'analytics'
ORDER BY shard_num, replica_num;
```

Group rows by `shard_num` and check `replica_num` within each group. This reports the configuration visible to the current node. To check whether replicas are in sync, you need more evidence. See the [system table reference](https://clickhouse.com/docs/reference/system-tables/clusters).

## Choose the right count

For a business metric, check which local tables the distributed table reads. For replication checks, compare replicas of the same shard over the same time interval. Look at replication progress and write routing if their counts diverge.

See the [Distributed table engine](https://clickhouse.com/docs/engines/table-engines/special/distributed) and the [ClickHouse cluster example](https://github.com/destinyoooo/docker-compose-clickhouse).
