---
title: Kubernetes 核心组件如何分工？
description: Kubernetes 控制面、节点组件和常用插件各自负责什么？为什么调度器和 kubelet 不用直接通信，kubelet 却要直接调用容器运行时？
date: 2026-12-30
published: 2026-12-30T14:54:18+08:00
tag: Kubernetes
---

Kubernetes 集群由[控制面和工作节点](https://kubernetes.io/zh-cn/docs/concepts/overview/components/)组成。控制面管理整个集群，节点上的组件负责运行和维护分配到本机的 Pod。

比如，kube-scheduler 决定 Pod 跑在哪个节点上，那个节点的 kubelet 负责把 Pod 跑起来。**调度器怎么把结果告诉 kubelet？** 图里这两个组件之间没有连线，它们都连到了 kube-apiserver。

图中箭头从发起请求的一方指向接收方，只画出主要的调用关系。

<a href="/images/kubernetes-components.svg">
  <img src="/images/kubernetes-components.svg" width="790" style="display: block; margin: 1em auto; height: auto;"
    alt="kubectl、控制器、调度器、kubelet、kube-proxy 和 CoreDNS 访问 kube-apiserver，由它读写 etcd。节点上的 kubelet 通过 CRI 调用容器运行时，运行时调用 CNI 插件。" />
</a>

<details>
<summary>查看架构图源码</summary>

```mermaid
flowchart TB
    U["kubectl<br/>命令行客户端"]
    subgraph CP["控制面"]
        C["kube-controller-manager<br/>运行各类控制器"]
        S["kube-scheduler<br/>为 Pod 选择节点"]
        E["etcd<br/>保存集群状态"]
        A["kube-apiserver<br/>提供 Kubernetes API"]
        C -->|观察和更新对象| A
        S -->|监听 Pod、提交绑定| A
        A -->|读写对象| E
    end
    U -->|提交请求| A
    subgraph N["工作节点"]
        P["kube-proxy<br/>维护 Service 转发规则"]
        K["kubelet<br/>管理本机 Pod"]
        R["容器运行时<br/>拉取镜像、启停容器"]
        F["CNI 插件<br/>配置 Pod 网络"]
        K -->|CRI| R
        R -->|调用| F
    end
    D["CoreDNS<br/>集群 DNS 插件"]
    B["应用 Pod"]
    D -->|监听 Service 等对象| A
    P -->|监听 Service 和 EndpointSlice| A
    K -->|监听 Pod、上报状态| A
    B -->|查询服务名| D
```

</details>

## 一、控制面

### kube-apiserver

API Server 是集群的管理入口。Deployment、Pod、Service 都是它对外提供的 API 对象。无论是你用命令行客户端 `kubectl` 创建 Deployment，还是 kubelet 更新 Pod 状态，请求都发到这里。

API Server 负责[认证和鉴权](https://kubernetes.io/zh-cn/docs/concepts/security/controlling-access/)。写请求通过准入和校验后，它把变更保存到 etcd。

它还提供 [Watch 接口](https://kubernetes.io/zh-cn/docs/reference/using-api/api-concepts/#efficient-detection-of-changes)。组件可以向 API Server 订阅自己关心的对象，持续收到新增、修改和删除事件。

### etcd

etcd 是保存集群状态的分布式键值存储。Deployment 期望有几个副本、Pod 分到了哪个节点、容器是否就绪，都记录在相应的 API 对象里。

**图中只有 API Server 直接读写 etcd。** 控制器、调度器和 kubelet 查询集群状态时，访问的都是 API Server。

### kube-controller-manager

这个进程里运行着多个[控制器](https://kubernetes.io/zh-cn/docs/concepts/architecture/controller/)。每个控制器持续观察一组对象，对照期望状态和当前状态，通过 API Server 做出调整。

- **[Deployment](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/deployment/) 控制器**管理 ReplicaSet。按默认策略滚动更新时，它逐步增加新版本的副本，减少旧版本的副本。
- **[ReplicaSet](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/replicaset/) 控制器**管理 Pod。它对比期望副本数和实际管理的 Pod 数量，按需创建或删除 Pod。
- **EndpointSlice 控制器**根据 Service 的选择器找到匹配的 Pod，把后端地址、端口和就绪情况写入 [EndpointSlice](https://kubernetes.io/zh-cn/docs/concepts/services-networking/endpoint-slices/)。

### kube-scheduler

[调度器](https://kubernetes.io/zh-cn/docs/concepts/scheduling-eviction/kube-scheduler/)给还没分配节点的 Pod 选一台合适的机器。它根据资源申请、节点亲和性等条件筛选节点，给候选节点打分，然后向 API Server 提交绑定请求。

**调度器和 kubelet 靠 Pod 的 `spec.nodeName` 字段交接。** 比如调度器选中了 `worker-2`，API Server 处理绑定请求时就把 `worker-2` 写进这个字段。该节点的 kubelet 通过 Watch 得知有新 Pod 分给了自己。

### cloud-controller-manager（可选）

[云控制器管理器](https://kubernetes.io/zh-cn/docs/concepts/architecture/cloud-controller/)负责对接云厂商的 API。比如，你创建了一个 `LoadBalancer` 类型的 Service，云控制器管理器中的服务控制器就可以向云厂商申请负载均衡器，再把分配到的地址写回 Service 的状态。

## 二、节点组件

### kubelet

每个节点上都有一个 kubelet。它按照 Pod 的配置挂载卷、调用容器运行时启动容器、执行健康检查，并向 API Server 上报 Pod 和节点的状态。

容器进程退出时，kubelet 可以按重启策略在原 Pod 里重启容器。如果删掉了整个 Pod，导致 ReplicaSet 缺少副本，就由 ReplicaSet 控制器创建新 Pod。

### 容器运行时

[containerd 和 CRI-O](https://kubernetes.io/zh-cn/docs/setup/production-environment/container-runtimes/) 是常见的容器运行时，负责拉取镜像、创建 Pod 沙箱、启动和停止容器。kubelet 通过容器运行时接口 [CRI](https://kubernetes.io/zh-cn/docs/concepts/containers/cri/) 调用它们。

### kube-proxy

kube-proxy 通过 API Server 监听 Service 和 EndpointSlice，维护本机的转发规则。以使用标签选择 Pod 的普通 ClusterIP Service 为例，Service 给出访问地址和端口，EndpointSlice 列出后端 Pod 的地址、端口和就绪情况。

在 Linux 的 [iptables 模式](https://kubernetes.io/zh-cn/docs/reference/networking/virtual-ips/)下，**kube-proxy 写规则，内核按规则转发连接**。有些网络插件也能实现这套转发功能，这类集群可以省去 kube-proxy。

## 三、常用插件

### CNI 网络插件

容器运行时创建 Pod 沙箱时，会调用 [CNI 插件](https://kubernetes.io/zh-cn/docs/concepts/extend-kubernetes/compute-storage-net/network-plugins/)为普通 Pod 配置网卡、IP 地址和路由。CNI 是运行时和网络插件之间的接口。

### CoreDNS

CoreDNS 提供[集群内的域名解析](https://kubernetes.io/zh-cn/docs/concepts/services-networking/dns-pod-service/)。它通过 API Server 监听 Service 等对象，回答 Pod 发来的 DNS 查询。

访问普通的 ClusterIP Service 时，CoreDNS 把服务名解析成 ClusterIP，节点上的转发规则再把连接送到后端 Pod。替换 Pod 时，EndpointSlice 控制器更新后端列表，kube-proxy 随之更新转发规则，DNS 解析结果保持不变。

## 四、组件之间如何通信

前面调度器和 kubelet 靠同一个 Pod 对象交接工作，EndpointSlice 控制器和 kube-proxy 也用同样的方式配合。**一方通过 API Server 更新对象，另一方通过 Watch 得知变化。**

有些操作则需要直接联系节点。同样是用 `kubectl` 查看一个 Pod，两条命令拿到数据的地方就不同。

- **`kubectl get pod web`** 读取名为 `web` 的 Pod 对象。你看到的容器状态来自 kubelet 最近一次上报。
- **`kubectl logs web`** 获取容器日志。API Server 会[联系 Pod 所在节点的 kubelet](https://kubernetes.io/zh-cn/docs/concepts/architecture/control-plane-node-communication/)，由 kubelet [读取日志文件](https://kubernetes.io/zh-cn/docs/concepts/cluster-administration/logging/)并返回内容。

所以，当 API Server 连不上这个节点的 kubelet 时，你仍然可能查到 Pod 的状态，却拉不到它的日志。

具体到一次部署，可以接着看[《执行一次 kubectl apply，背后发生了什么？》](/posts/kubectl-apply/)和[《Kubernetes Pod 生命周期》](/posts/kubernetes-pod-lifecycle/)。
