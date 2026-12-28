---
title: Investigating slow Redis queries
description: Compare client latency with the command execution time recorded in the Redis slow log.
date: 2026-11-24
tag: Redis
---

> Sample article · Understanding a gap in latency measurements.

A Redis call takes 80 milliseconds on the client. Its command takes three milliseconds according to the slow log. Where did the rest of the time go?

## Check what the log covers

The Redis slow log measures server-side command execution. The client also spends time waiting for a connection, sending data and receiving a response. Check the threshold, retention limit and latest entries.

```shell
redis-cli CONFIG GET slowlog-log-slower-than
redis-cli CONFIG GET slowlog-max-len
redis-cli SLOWLOG GET 10
```

Durations use microseconds, so `3000` means three milliseconds. The latest ten entries may already be outside the incident window. Check the node that actually handled the request. See the [SLOWLOG GET reference](https://redis.io/docs/latest/commands/slowlog-get/) for the fields.

## Match the call

Narrow down entries by time, command and client identity. When many similar requests arrive together, timestamps alone may be ambiguous. Instrument connection acquisition separately from the time after sending the request. Check for retries too.

## Follow the measurements

If the client spent 60 of those 80 milliseconds acquiring a connection, examine pool utilization and how long clients hold connections. If most of the delay followed the send, investigate server queueing, response size and network latency. The three-millisecond entry alone cannot identify the network as the cause.
