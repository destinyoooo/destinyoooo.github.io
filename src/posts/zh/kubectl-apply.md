---
title: 执行一次 kubectl apply，背后发生了什么？
description: 集群里没有一台符合要求的节点，kubectl apply 却返回了 created。从 Deployment 写入 etcd 到 Pod 就绪，看看控制器、调度器和 kubelet 如何通过 API Server 协作。
date: 2026-12-30
published: 2026-12-30T14:28:48+08:00
tag: [Kubernetes, kubectl]
---

假设要部署一个单副本的 Nginx。Pod 模板里写了 [`nodeSelector`](https://kubernetes.io/zh-cn/docs/concepts/scheduling-eviction/assign-pod-node/)，要求节点带有 `disk=ssd` 标签。集群里没有一台节点符合条件，第一次部署时，终端却打印了这样一行。

```text
$ kubectl apply -f deployment.yaml
deployment.apps/apply-demo created
```

这行输出说的是 **Deployment 创建成功**。等你看到它时，集群里可能连 Pod 对象都还没有。

过了一会儿，一台符合条件的节点加入了集群。没有人再执行 `apply`，Nginx 就在这台机器上跑了起来。谁在跟进这次部署？

图中每个组件各占一列。`Controller` 列标出了 Deployment 控制器和 ReplicaSet 控制器各自的操作。蓝色实线表示写请求，绿色虚线表示响应或 Watch 事件。只画出首次写入的响应。

<a href="/images/kubectl-apply.svg">
  <img src="/images/kubectl-apply.svg" width="790" style="display: block; margin: 1em auto; height: auto;"
    alt="kubectl 向 API Server 提交 Deployment。API Server 将对象写入 etcd，Controller 创建 ReplicaSet 和 Pod，Scheduler 提交绑定，kubelet 上报就绪状态。" />
</a>

<details>
<summary>查看时序图源码</summary>

```mermaid
sequenceDiagram
    participant U as kubectl
    participant A as API Server
    participant E as etcd
    participant C as Controller
    participant S as Scheduler
    participant K as kubelet
    U->>A: 创建 Deployment
    A->>E: 保存 Deployment
    E-->>A: 写入成功
    A-->>U: 201 Created
    Note over C: Deployment 控制器
    E-->>A: Deployment 变更
    A-->>C: 新增 Deployment
    C->>A: 创建 ReplicaSet
    A->>E: 保存 ReplicaSet
    Note over C: ReplicaSet 控制器
    E-->>A: ReplicaSet 变更
    A-->>C: 新增 ReplicaSet
    C->>A: 创建 Pod
    A->>E: 保存 Pod
    E-->>A: Pod 变更
    A-->>S: 新增待调度的 Pod
    Note left of S: 暂无匹配节点，Pod 保持 Pending
    A-->>S: 符合条件的节点加入
    S->>A: 提交 Binding
    A->>E: 写入 spec.nodeName
    E-->>A: Pod 绑定变更
    A-->>K: Pod 已分配到本机
    Note left of K: 启动容器，就绪检查通过
    K->>A: 更新 Pod 状态
    A->>E: 保存 Ready=True
    Note over C: ReplicaSet 控制器
    E-->>A: Pod 状态变更
    A-->>C: Pod 已就绪
    C->>A: 更新 ReplicaSet 状态
    A->>E: 保存 readyReplicas=1
    Note over C: Deployment 控制器
    E-->>A: ReplicaSet 状态变更
    A-->>C: 就绪副本数变为 1
    C->>A: 更新 Deployment 状态
    A->>E: 保存 readyReplicas=1
```

</details>

## 一、API Server 写入了什么

默认的客户端 `apply` 会先向 API Server 查询同名 Deployment。假设命名空间是 `default`，第一次查询返回 `404 Not Found`，`kubectl` 随后发出 `POST` 创建对象。

```http
GET /apis/apps/v1/namespaces/default/deployments/apply-demo
POST /apis/apps/v1/namespaces/default/deployments
```

如果 Deployment 已经存在，`kubectl` 会[计算补丁](https://kubernetes.io/zh-cn/docs/tasks/manage-kubernetes-objects/declarative-config/)，按需发送 `PATCH`。

API Server 先[验证身份、检查权限](https://kubernetes.io/zh-cn/docs/concepts/security/controlling-access/)。创建请求通过准入和校验后，API Server 把 Deployment 写入 [etcd](https://kubernetes.io/zh-cn/docs/concepts/overview/components/)。这时存下来的是一个 Deployment 对象，其中有期望副本数 `spec.replicas: 1`，也有创建 Pod 要用的模板 `spec.template`。

etcd 是集群的键值存储。它负责持久化这些对象，选节点的工作由调度器负责。只要 `nodeSelector` 写法合法、符合准入策略，当前没有匹配的节点也不影响创建 Deployment。etcd 确认写入后，API Server 就可以返回 `201 Created`。

## 二、两个控制器怎么发现变化

API Server 通过 [Watch 跟踪 etcd 中的变化](https://kubernetes.io/blog/2024/08/15/consistent-read-from-cache-beta/)，更新自己的缓存。控制器则向 API Server [发起 Watch 请求](https://kubernetes.io/zh-cn/docs/reference/using-api/api-concepts/#efficient-detection-of-changes)，持续接收自己关心的资源变化。控制器自己维护本地缓存，不用直连 etcd。

这些 Watch 连接通常在你敲下命令前就已建立。控制器甚至可能在终端打印 `created` 之前就收到新增事件。

收到事件后，运行在 `kube-controller-manager` 里的[控制器](https://kubernetes.io/zh-cn/docs/concepts/architecture/controller/)会根据缓存里的当前状态，判断还差什么。

1. **Deployment 控制器**发现还没有和这份 Pod 模板对应的 ReplicaSet，于是向 API Server 请求创建一个 ReplicaSet，期望副本数为 1。
2. **ReplicaSet 控制器**看到这个 [ReplicaSet](https://kubernetes.io/zh-cn/docs/concepts/workloads/controllers/replicaset/) 要维持 1 个副本，实际管理的 Pod 是 0 个，于是按模板向 API Server 请求创建一个 Pod。

这又是两次独立的写入。每次都由 API Server 把对象存进 etcd。如果以后有人误删了这个 Pod，ReplicaSet 控制器会再次发现少了一个副本，自动补上。

## 三、Scheduler 等到了一台新节点

新 Pod 的 `spec.nodeName` 还是空的。默认调度器 [kube-scheduler](https://kubernetes.io/zh-cn/docs/concepts/scheduling-eviction/kube-scheduler/) 观察到这个 Pod 后，开始筛选节点。开头那个 `disk=ssd` 条件把所有节点都排除了。

这时执行 `kubectl describe pod -l app=apply-demo`，通常能在 `Events` 里看到 `FailedScheduling`。Pod 保持 `Pending`，还没有 kubelet 接手。

后来，带有 `disk=ssd` 标签的 `worker-3` 加入集群。调度器通过 API Server 观察到新节点，重新尝试调度。假设它的资源够用，也符合其他约束，这次就有了候选节点。如果有多台符合条件，调度器还会给候选节点打分。

选中 `worker-3` 后，调度器向 API Server 提交 [Binding 请求](https://github.com/kubernetes/kubernetes/blob/v1.36.1/pkg/registry/core/pod/storage/storage.go#L213-L268)，API Server 在原来的 Pod 上写入 `spec.nodeName: worker-3`，把更新保存到 etcd。**从等待调度到绑定成功，Pod 的 UID 一直没变。**

## 四、就绪状态怎么传回来

`worker-3` 上的 kubelet 通过 API Server 监听 `spec.nodeName` 为 `worker-3` 的 Pod。看到这次绑定后，它通过容器运行时[启动容器](/posts/kubernetes-pod-lifecycle/#节点上如何启动容器)，并通过 API Server 持续更新 Pod 的 `status`。

等 Nginx 通过就绪检查，状态会这样逐级传回来。

| 顺序 | 谁发起更新 | 通过 API Server 更新了什么 |
| :---: | --- | --- |
| 1 | kubelet | Pod 的 `Ready` 条件变成 `True` |
| 2 | ReplicaSet 控制器 | [统计就绪的 Pod](https://github.com/kubernetes/kubernetes/blob/v1.36.1/pkg/controller/replicaset/replica_set_utils.go#L104-L140)，把 ReplicaSet 的 `status.readyReplicas` 更新为 1 |
| 3 | Deployment 控制器 | [汇总关联的 ReplicaSet](https://github.com/kubernetes/kubernetes/blob/v1.36.1/pkg/controller/deployment/sync.go#L497-L518)，把 Deployment 的 `status.readyReplicas` 更新为 1 |

这就是 `kubectl get deployment apply-demo` 里 `READY` 一列从 `0/1` 变成 `1/1` 的过程。**右边的 1 在第一次 `apply` 时就写进了 `spec`，左边的 1 要等就绪状态逐级传回来。**

<details>
<summary>展开示例清单和观察命令</summary>

把下面的清单保存为 `deployment.yaml`，在测试集群的空命名空间里运行。如果集群里已有满足条件的节点，Pod 可能很快就完成调度。

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: apply-demo
  labels:
    app: apply-demo
spec:
  replicas: 1
  selector:
    matchLabels:
      app: apply-demo
  template:
    metadata:
      labels:
        app: apply-demo
    spec:
      nodeSelector:
        disk: ssd
      containers:
        - name: nginx
          image: nginx:stable-alpine
          readinessProbe:
            httpGet:
              path: /
              port: 80
```

```bash
kubectl get nodes -l disk=ssd
kubectl apply -f deployment.yaml
kubectl get deployment,rs,pod -l app=apply-demo -o wide
kubectl describe pod -l app=apply-demo
```

如果刚执行完 `apply` 还查不到 Pod，稍等片刻再查。可以在新节点加入前就开始观察 Pod 的 UID、所在节点和容器就绪状态。

```bash
kubectl get pod -l app=apply-demo -w \
  -o custom-columns='UID:.metadata.uid,NODE:.spec.nodeName,READY:.status.containerStatuses[*].ready'
```

如果一直没有匹配的节点，Pod 就会停在 `Pending`。按 `Ctrl+C` 停止观察，用 `kubectl delete deployment apply-demo` 清理实验资源。

</details>
