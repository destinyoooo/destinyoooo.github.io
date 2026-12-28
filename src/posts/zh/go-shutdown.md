---
title: Go 服务如何优雅退出
description: 为什么主进程提前结束会中断请求，以及如何让它等待 Shutdown 完成。
date: 2026-12-18
tag: Go
---

> 示例文章 · 用一个 HTTP 服务演示退出顺序。

一次导出请求需要 3 秒。开始导出 1 秒后，服务收到了部署系统发来的退出信号。剩下的 2 秒里，谁来保证连接还在？

## 先看谁在等待

调用 `Shutdown` 后，`ListenAndServe` 会很快返回 `http.ErrServerClosed`。这时服务已经停止接收新连接，之前的请求却可能还在写响应。如果主函数也跟着返回，导出就会中断。

可以把监听放在单独的 goroutine 里，让主流程负责等待退出。下面的 `stop` 在收到退出信号时被取消。

```go
func serve(stop context.Context, srv *http.Server) error {
	done := make(chan error, 1)
	go func() {
		done <- srv.ListenAndServe()
	}()

	select {
	case err := <-done:
		return err
	case <-stop.Done():
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(ctx)
	}
}
```

## 给现有请求留出时间

这里给 `Shutdown` 单独创建了一个 10 秒的超时上下文。如果从已经取消的 `stop` 派生，新上下文会立即取消，正在执行的请求就得不到预留的时间。10 秒是示例值，实际设置还要给进程清理其他资源留出时间。

## 验证退出顺序

1. 发起耗时 3 秒的请求，在第 1 秒发出退出信号。
2. 用新连接再次访问，确认服务已停止接收连接。
3. 检查第一个请求能否收到完整响应，以及进程是否在响应写完后退出。

如果服务使用了 WebSocket，还需单独管理这些长连接。[Go 标准库文档](https://pkg.go.dev/net/http#Server.Shutdown)列出了 `Shutdown` 等待的连接范围。
