---
title: Kubernetes Pod 生命周期
description: 把 Deployment 从 0 个副本扩到 1 个，再缩回 0，看看一个 Pod 如何被创建、调度到节点、启动容器，直到进程退出、对象被删除。
date: 2026-12-30
published: 2026-12-30T14:28:46+08:00
tag: Kubernetes
---

把一个 Deployment 的副本数从 0 调到 1，等服务就绪，再调回 0。跟踪这一个副本，就能看到一个 Pod 从创建到销毁的全过程。

图中的服务只有一个应用容器，配置了 HTTP 就绪探针，流量由 Service 转发。绿色区域里，Pod 一直处于 `Running` 阶段，`Ready` 条件可以反复变化。缩容时，流量摘除和容器退出并行进行。

<a href="/images/kubernetes-pod-lifecycle.svg">
  <img src="/images/kubernetes-pod-lifecycle.svg" width="560" style="display: block; margin: 1em auto; height: auto;"
    alt="Pod 在 Running 阶段通过就绪检查后可接收新连接。删除时，控制面更新服务端点，节点同时停止容器。" />
</a>

<details>
<summary>查看流程图源码</summary>

```mermaid
flowchart TD
    subgraph P["Pending"]
        A["API Server 创建 Pod 并分配 UID"] --> B["调度器选择节点并绑定 Pod"]
        B --> C["kubelet 准备卷、网络和镜像"]
        C --> D["依次运行普通 Init 容器（如有）"]
    end
    subgraph R["Running"]
        E["应用容器启动"] --> Q["kubelet 定期执行 HTTP 就绪检查"]
        E -->|按策略重启| E
        Q -->|预热中，返回 503| N["Ready = False"]
        N -->|检查通过，返回 200| Y["Ready = True"]
        Y -.->|连续失败达阈值| N
        Y --> S["更新转发规则，可接收新连接"]
    end
    D --> E
    R -->|全部退出，不再重启| F["Succeeded 或 Failed"]
    R -->|收到删除请求| G["API Server 标记删除"]
    subgraph T["并行处理"]
        subgraph L["流量摘除"]
            L1["更新 EndpointSlice"] --> L2["terminating = true<br/>ready = false"]
            L2 --> L3["节点更新转发规则"]
            L3 --> L4["停止分配常规新连接"]
        end
        subgraph K["容器退出"]
            K1["执行 preStop（如有）"] --> K2["发送停止信号<br/>通常为 SIGTERM"]
            K2 --> K3["等待进程退出<br/>超时发送 SIGKILL"]
            K3 --> K4["kubelet 上报终态"]
        end
    end
    G --> L1
    G --> K1
    F -->|删除或回收| H["移除 Pod 对象"]
    K4 -->|满足删除条件| H
```

</details>

## 创建与调度

改完副本数，Deployment 控制器会调整 [ReplicaSet](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/replicaset/) 的副本数。ReplicaSet 控制器发现少了一个副本，就按模板向 API Server 提交创建 Pod 的请求。

API Server 校验请求，给新 Pod 分配唯一标识 UID，把对象写入 etcd。此时即使还没选好节点，`kubectl get pods` 也能查到它。

[调度器](https://kubernetes.io/zh-cn/docs/concepts/scheduling-eviction/kube-scheduler/)根据 Pod 申请的资源、节点亲和性等条件筛选节点，打分后选定一台，完成绑定。选中的节点名会写入 `spec.nodeName`。

**一个 Pod 只会绑定到一个节点。** 如果这台机器坏了，控制器可以在别处补一个副本。新 Pod 有自己的 UID，原来的 Pod 不会搬过去。

## 节点上如何启动容器

节点上的 kubelet 看到分给自己的 Pod 后，先挂载所需的卷，再通过容器运行时创建 Pod 沙箱、配置网络。这个沙箱为同一 Pod 里的容器提供共享的网络环境，所以它们能通过 `localhost` 互相访问。

接下来，kubelet 按需拉取镜像。如果配置了[普通 Init 容器](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/init-containers/)，就按顺序逐个运行，前一个成功退出才启动下一个。全部完成后，才轮到应用容器。

等调度和拉镜像都属于 `Pending` 阶段，但 `kubectl` 的 `STATUS` 列在拉镜像时可能显示 `ContainerCreating`。想知道卡在哪一步，可以执行 `kubectl describe pod <名称>`，先看 `Node` 有没有值，再看末尾的 `Events`。

## 运行与就绪

一个 HTTP 服务启动后，可能还要花十几秒加载缓存。这段时间里，`kubectl get pods` 的输出可能是这样。

```text
READY   STATUS    RESTARTS
0/1     Running   0
```

进程已经在跑，Pod 的 `status.phase` 是 `Running`。但缓存还没加载完，应用给[就绪探针](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/probes/)返回 503。唯一的容器还没就绪，所以是 `0/1`。

缓存加载完，探针收到 200，`READY` 变成 `1/1`，Pod 的 [`Ready` 条件](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/pod-condition/)也变为 `True`。等转发规则更新后，Service 就能把新连接分给它。

探针还会继续检查。如果连续失败次数达到 `failureThreshold`，`Ready` 会回到 `False`。这时进程仍在运行，就绪检查失败本身不会重启容器。

## 容器退出以后

Deployment 的 Pod 使用 `restartPolicy: Always`。如果服务进程自己退出了，kubelet 会在原 Pod 内重启容器。`RESTARTS` 增加，Pod 的 UID 和所在节点都没变。

换成一个导出报表的 Job，情况就不同了。假设 Pod 只有一个容器，重启策略是 `Never`。程序写完报表，以退出码 0 结束，Pod 进入 `Succeeded`。如果程序以非零状态退出，Pod 就进入 `Failed`。

这两种都是[终态](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/pod-lifecycle/#pod-phase)。容器已经停了，Pod 对象仍然可以保留，方便查看退出码和日志，直到它被删除或回收。

## 缩容与删除

现在把副本数调回 0。ReplicaSet 控制器发起删除请求，API Server 在 Pod 上记录 `deletionTimestamp` 和宽限期。`kubectl` 显示的 `Terminating` 表示删除正在进行，`status.phase` 里查不到这个值。删除也可以发生得更早，比如 Pod 还在等待调度时就取消了部署。

[正常删除](https://kubernetes.io/zh-cn/docs/concepts/workloads/pods/pod-termination/)时，节点和控制面会同时处理这次变更。

- **节点上**，如果配置了 `preStop`，kubelet 先执行它，再让容器运行时给主进程发送停止信号，通常是 `SIGTERM`。默认宽限期是 30 秒，包含 `preStop` 的耗时。宽限期结束后，容器运行时会用 `SIGKILL` 强制终止仍未退出的进程。
- **控制面上**，如果有匹配的 Service，[EndpointSlice](https://kubernetes.io/zh-cn/docs/concepts/services-networking/endpoint-slices/) 控制器会把对应端点的 `terminating` 设为 `true`。默认情况下，端点的 `ready` 也会变为 `false`。各节点据此更新转发规则，常规新连接就不再分给这个端点。

两边没有固定的先后顺序。应用收到停止信号时，某些节点可能还没更新完转发规则，已有连接上也可能还有请求在处理。

容器停止后，kubelet 上报 Pod 的终态，节点清理网络和卷挂载。如果对象上还有 [Finalizer](https://kubernetes.io/zh-cn/docs/concepts/overview/working-with-objects/finalizers/)，还得等对应的控制器完成清理并移除它。满足删除条件后，API Server 才会移除这个 Pod 对象。

## 用 Nginx 观察一次扩缩容

在测试集群的空命名空间里，开一个终端观察 Pod 的变化。

```bash
kubectl get pods -l app=pod-demo -w
```

另一个终端创建 Deployment，再扩到一个副本。

```bash
kubectl create deployment pod-demo --image=nginx:stable-alpine --replicas=0
kubectl scale deployment pod-demo --replicas=1
```

等第一个终端出现 `1/1 Running`，查看 Pod 事件，再缩回 0。

```bash
kubectl describe pods -l app=pod-demo
kubectl scale deployment pod-demo --replicas=0
kubectl wait --for=delete pod -l app=pod-demo --timeout=90s
```

`Events` 里可以对照 `Scheduled`、`Pulled`、`Created` 和 `Started`。这个例子没配就绪探针，也没有创建 Service，观察的是 Pod 本身。

等 `kubectl wait` 确认 Pod 已删除，按 `Ctrl+C` 停止观察，用 `kubectl delete deployment pod-demo` 清理实验。
