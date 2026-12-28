---
title: Go 请求已经超时了，为什么 Goroutine 还在运行？
description: 用 Go 的 testing/synctest 复现调用方超时后无人接收结果的场景，从 goroutine 堆栈找到卡住的发送语句，再验证两种修复方法。
date: 2026-08-05
published: 2026-12-28T17:38:16+08:00
tag: [Go, pprof]
---

> **请求超时会关闭 `ctx.Done()`，但不会强制停止后台 Goroutine。** 如果它阻塞在 `out <- result`，而唯一的接收方已经返回，它就会一直等下去。要让它退出，发送时也得有机会响应取消，或者给这一次结果留出缓冲位置。

假设一个接口要计算一份报价。调用方最多等 10 毫秒，计算要花 50 毫秒。为了按时返回，你把计算放进一个 Goroutine，用无缓冲 Channel 把结果交回来。

到了第 10 毫秒，接口按预期返回超时。到了第 50 毫秒，报价也算完了。**这时候还有谁在接收报价？**

## 超时的是接收方

把两个 Goroutine 拆开看。调用方在下面两个分支里选一个，拿到报价就返回，等到超时也返回。

```go
select {
case price := <-out:
	return price, nil
case <-ctx.Done():
	return 0, ctx.Err()
}
```

计算方最后只做了一件事。

```go
out <- price
```

无缓冲 Channel 上的发送需要接收方配合。调用方已经离开了 `select`，也没有其他人读 `out`。即使此时 [Context 的取消信号](https://pkg.go.dev/context#Context)已经送达，单独的发送语句也不会去检查它。

多等 40 毫秒才算完，和算完之后永远发不出去，是两个不同的问题。前者意味着多做了一段无用的计算，后者会让每次走到这条路径的请求都留下一个 Goroutine。

## 写一个会失败的测试

怎么证明它卡在发送上？只看 Goroutine 总数很难排除其他后台任务的干扰。这里直接观察计算方有没有退出，再看它停在哪一行。

我使用 Go 1.25.7 标准库里的 [`testing/synctest`](https://pkg.go.dev/testing/synctest)。测试函数和它启动的 Goroutine 共享一套虚拟时钟。只有当它们都进入符合条件的阻塞状态时，虚拟时间才会往前走。所以可以明确安排“先超时，后算完”，无需猜测机器忙时该多睡几毫秒。

在空目录执行 `go mod init example.org/timeoutdemo`，把下面的代码保存为 `timeout_test.go`。

```go
package timeout

import (
	"context"
	"os"
	"runtime/pprof"
	"testing"
	"testing/synctest"
	"time"
)

func TestTimeout(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
		defer cancel()
		out := make(chan int)
		exited := make(chan struct{})

		go func() {
			defer close(exited)
			time.Sleep(50 * time.Millisecond)
			out <- 42
		}()

		select {
		case <-out:
			t.Fatal("结果比超时先到")
		case <-ctx.Done():
			t.Log(ctx.Err())
		}

		time.Sleep(50 * time.Millisecond)
		synctest.Wait()
		select {
		case <-exited:
			t.Log("发送方已退出")
		default:
			t.Error("发送方仍在等待")
			pprof.Lookup("goroutine").WriteTo(os.Stdout, 2)
			<-out // 仅在失败后接收，清理现场
			<-exited
		}
	})
}
```

这里有两个用来观察现场的细节。

- `exited` 只由计算方在返回时关闭。调用方超时后，测试再推进 50 毫秒，已经越过了报价完成的时间点。
- `synctest.Wait()` 等其他 Goroutine 都退出或进入持久阻塞状态。测试此时才检查 `exited`。如果它还没关闭，先记录失败并打印堆栈，最后才接走报价，让被卡住的 Goroutine 能够退出。

运行测试，**第一次预期会失败**。

```bash
go test -race -v -count=1
```

我得到的输出节选如下，省略了路径和无关的堆栈。

```text
timeout_test.go:29: context deadline exceeded
timeout_test.go:38: 发送方仍在等待
goroutine 7 [chan send (durable), synctest bubble 1]:
    ...
    timeout_test.go:22
--- FAIL: TestTimeout (0.00s)
```

第 22 行正是 `out <- 42`。这里的 `durable` 来自测试环境，在线上看 [goroutine profile](https://pkg.go.dev/runtime/pprof#Profile.WriteTo) 时，重点找 `chan send` 和它下面的业务代码位置。单次采样看见发送阻塞很正常。如果请求已经结束，同一处发送栈仍在持续累积，就要追查接收方是不是提前退出了。

## 让发送方也能收到取消

保留无缓冲 Channel，把测试里单独的 `out <- 42` 换成下面这段。

```go
select {
case out <- 42:
case <-ctx.Done():
	return
}
```

再运行同一条测试命令。超时时间依旧是 10 毫秒，计算仍要 50 毫秒。区别在于计算结束时，发送没有接收方，取消分支却已经可以执行，于是计算方返回，`exited` 随之关闭。

```text
context deadline exceeded
发送方已退出
--- PASS: TestTimeout (0.00s)
```

这段代码解决的是**结果没人接时如何退出**。如果发送和取消同时就绪，[Go 的 `select`](https://go.dev/ref/spec#Select_statements) 可能选择其中任何一个，不能靠把取消分支写在前面来保证它优先。

## 缓冲区设为 1 也可以吗

可以。回到最初失败的版本，保留原来的 `out <- 42`，只改创建 Channel 的一行。

```go
out := make(chan int, 1)
```

这里每次请求独享一个 Channel，只有一个计算方，而且它最多发送一次。调用方即使已经超时，唯一的结果仍然放得进去，计算方就能正常返回。我用 `go test -race -v -count=3` 分别跑了取消分支和单槽缓冲两个版本，两组都连续通过了三次。

如果计算方改成分批发送报价，第一批就可能把缓冲区填满，第二批又会卡住。对这种会连续产生结果的任务，可以让[每次发送都有取消分支](https://go.dev/blog/pipelines)，并在准备下一批之前检查是否还需要继续。

## 如果希望第 10 毫秒就停下来

再看一眼修复后的测试。两种写法都保留了 `time.Sleep(50 * time.Millisecond)`。调用方在第 10 毫秒离开，计算方要到第 50 毫秒才有机会处理取消。

如果实际工作是数据库查询，就把请求的 `ctx` 传给支持取消的 `QueryContext`。如果是长时间计算，可以把工作拆成若干批，在批次之间检查 `ctx.Err()`。如果接口只需要等待一次本身就支持取消的操作，还可以直接调用它，省去额外的 Goroutine 和结果 Channel。

排查这类超时，我会分别问两件事。**工作进行到一半，谁能让它停下来？工作已经完成，谁还在等它的结果？** 这两个问题对应的阻塞位置不同，需要分别验证。
