---
title: Graceful shutdown in Go
description: How to keep the main goroutine alive while an HTTP server finishes in-flight requests.
date: 2026-12-18
tag: Go
---

> Sample article · Shutting down an HTTP server.

An export takes three seconds. One second in, a rollout signals the process to stop. What keeps the connection alive for those final two seconds?

## Decide who waits

When `Shutdown` starts, `ListenAndServe` promptly returns `http.ErrServerClosed`. The server has stopped accepting new connections, but the export may still be writing. If `main` returns now, the response gets cut short.

Run the listener in a goroutine and let the main flow wait for shutdown. In this example the caller cancels `stop` on a termination signal.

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

## Give open requests time

The ten-second deadline starts with a fresh context. A child of the cancelled `stop` context would inherit the cancellation immediately. Choose the deadline to leave enough time for other cleanup before the process is terminated.

## Check the sequence

1. Start a three-second request and signal shutdown after one second.
2. Use a fresh connection to check that the listener has closed.
3. Verify that the first client receives the entire response before the process exits.

Manage hijacked connections such as WebSockets separately. The [Go HTTP documentation](https://pkg.go.dev/net/http#Server.Shutdown) explains which connections the server waits for.
