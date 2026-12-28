---
title: MySQL 明明查不到这条数据，为什么还能更新成功？
description: 两个会话、两条任务，复现 InnoDB 可重复读下 SELECT 返回空集，UPDATE 却能修改一行的现象。再用另一行验证快照有没有刷新。
date: 2026-08-03
published: 2026-12-28T17:38:12+08:00
tag: [MySQL, InnoDB]
---

> **在 InnoDB 的可重复读隔离级别下，普通 `SELECT` 看到的是事务快照，`UPDATE` 可以改到快照建立后其他事务已提交的行。** 改完再查，当前事务还能看到自己写入的版本。

假设有一张任务表。调度程序收到任务编号 7，先查任务是否存在，再把状态从 `ready` 改成 `running`。排查日志时，你发现同一个事务里，查询返回了空集，紧接着的更新却影响了 1 行。

先排除几个常见干扰。下面只用一个 MySQL 实例，查询和更新走同一条连接，没有缓存，也没有读写分离。另开一个会话，负责在两次操作之间插入任务。

更新成功后，整个事务的快照会刷新吗？为了验证这一点，我让另一个会话同时插入 **7 和 8 两条任务**，只更新 7，留下 8 做对照。

## 用两个会话复现

实验环境是 MySQL 8.4.13，存储引擎为 InnoDB。开两个 MySQL 客户端窗口 A 和 B，选中同一个空的测试库，按下面的顺序操作。每个窗口都要保持原连接。

**第一步，在 A 建表、开启事务，做第一次普通查询。**

```sql
CREATE TABLE rr_tasks (
    id INT PRIMARY KEY,
    state VARCHAR(16) NOT NULL
) ENGINE=InnoDB;

SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
START TRANSACTION;
SELECT id, state FROM rr_tasks WHERE id IN (7, 8) ORDER BY id;
```

结果为空。这里的 `SET TRANSACTION` 只设置下一个事务的隔离级别。在这个例子里，A 的第一次普通查询建立了快照。后续这种不加锁的普通查询会复用它。先别提交 A。

**第二步，在 B 一次写入两条任务并提交。**

```sql
START TRANSACTION;
INSERT INTO rr_tasks (id, state) VALUES (7, 'ready'), (8, 'ready');
COMMIT;
```

**第三步，回到 A，原样再查一次。**

```sql
SELECT id, state FROM rr_tasks WHERE id IN (7, 8) ORDER BY id;
```

依然是空集。B 已经提交了，但这两行都不在 A 之前建立的快照里。

**第四步，仍在 A，尝试领取任务 7。**

```sql
UPDATE rr_tasks SET state = 'running' WHERE id = 7 AND state = 'ready';
SELECT ROW_COUNT() AS changed;
SELECT id, state FROM rr_tasks WHERE id IN (7, 8) ORDER BY id;
```

这是我得到的两个结果集。

```text
changed
1

id  state
7   running
```

任务 7 确实被改了，而且 A 能读到新状态。**和它一起提交的任务 8 仍然不可见。** 如果更新让整个快照都刷新了，8 也应该出现。

## 为什么只看到了 7

把三条语句分开看，就能解释这个看似矛盾的结果。

1. **普通查询用的是快照读。** InnoDB 的多版本并发控制（MVCC）允许同一行保留多个版本。A 沿用第一次查询的读视图，B 插入的两个版本都太新，往前也找不到更早的版本，所以返回空集。
2. **条件更新用的是当前读。** 更新需要锁住将要修改的记录。在这个按主键查找的例子里，B 已经提交，A 可以读到 7 的当前状态。它满足 `state = 'ready'`，于是 A 把它改成了 `running`。
3. **再次普通查询**仍使用原来的读视图，同时能看到本事务之前的修改。7 有 A 自己写入的版本，8 只有 B 写入的版本，于是结果里只剩 7。

[MySQL 的一致性读文档](https://dev.mysql.com/doc/refman/8.4/en/innodb-consistent-read.html)专门说明了这种情况。把它简单归结为“第二次查询看到了别人的新数据”，会漏掉中间那次写入。事实上，A 在更新之前连续做了两次普通查询，结果完全相同。

再在 A 执行下面两句，撤销领取操作并结束这个事务。

```sql
ROLLBACK;
SELECT id, state FROM rr_tasks WHERE id IN (7, 8) ORDER BY id;
```

这次能看到 `7 ready` 和 `8 ready`。A 只撤销了自己的状态变更，B 插入的两条记录都还在。

## 换成读已提交再跑一次

我换了一张空表，把第一步的隔离级别改成 `READ COMMITTED`，其余顺序不变。两轮实验的差别出现在 B 提交之后。

- **可重复读（RR）**　A 第二次查询仍为空，更新后只查到 `7 running`。
- **读已提交（RC）**　A 第二次查询已经能看到两条 `ready`，更新后查到 `7 running` 和 `8 ready`。

两轮的 `UPDATE` 都实际修改了 1 行。RC 下每次普通一致性读都会建立新的快照，所以 A 在动手更新之前就看到了 B 的提交。

## 领取任务该信哪一步

如果业务规则是“只允许把待领取的任务改为运行中”，可以把判断直接写进 `UPDATE` 的条件。上面的 `ROLLBACK` 已经把任务 7 恢复为 `ready`，正好可以试着连续领取两次。

```sql
START TRANSACTION;
UPDATE rr_tasks SET state = 'running' WHERE id = 7 AND state = 'ready';
SELECT ROW_COUNT() AS changed;
UPDATE rr_tasks SET state = 'running' WHERE id = 7 AND state = 'ready';
SELECT ROW_COUNT() AS changed;
ROLLBACK;
```

实测先返回 1，再返回 0。这里按主键定位，且每次匹配都会改变状态。第一次满足条件，第二次已不满足。**返回 0 只能说明这次没领到任务**，单凭这一点无法区分任务不存在和状态已改变。真正领取时，还要确认事务提交成功。

如果必须先读出任务内容再决定怎么改，可以在显式事务内对目标记录使用 [`SELECT ... FOR UPDATE`](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html)。它会加锁，并可能等待其他事务释放锁。只需要一次条件更新时，可以省掉前面那次查询。
