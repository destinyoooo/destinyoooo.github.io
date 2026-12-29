// 按 Go 1.25.7 的一条调度路径生成快照。只记录图中涉及的用户 G。
export const runtimeSource = 'https://github.com/golang/go/blob/go1.25.7/src/runtime/';

type Processor = {
  thread: number;
  running: number | null;
  next: number | null;
  queue: number[];
};

type State = {
  processors: Processor[];
  global: number[];
  waiting: number | null;
  syscall: { thread: number; g: number } | null;
  preempt: boolean;
};

type Frame = {
  state: State;
  title: string;
  detail: string;
  fn: string;
  source: string;
};

function simulation(local0: number[], local1: number[]) {
  const p0: Processor = { thread: 0, running: 1, next: null, queue: local0 };
  const p1: Processor = { thread: 1, running: 2, next: null, queue: local1 };
  const state: State = {
    processors: [p0, p1], global: [], waiting: null, syscall: null, preempt: false,
  };
  const frames: Frame[] = [];

  function record(title: string, detail: string, fn: string, line: number, file = 'proc.go') {
    frames.push({
      state: structuredClone(state), title, detail, fn,
      source: runtimeSource + file + '#L' + line,
    });
  }

  return { p0, p1, state, frames, record };
}

function basic() {
  const { p0, state, frames, record } = simulation([4], [5, 6]);
  state.global = [7, 8];
  p0.next = 3;
  record('两个 G 并行运行',
    'M0 持有 P0，正在执行 G1。M1 持有 P1，正在执行 G2。还有 6 个 G 已经就绪，等着被调度。',
    'execute', 3336);

  p0.queue.push(p0.next);
  p0.next = 9;
  record('G1 创建 G9',
    'G1 执行 go 语句。新建的 G9 放进 P0 的优先槽 runnext，原来的 G3 被移到本地队尾。G1 继续运行。',
    'runqput', 7058);

  p0.running = p0.next;
  p0.next = null;
  record('优先执行 G9',
    'G1 结束。M0 从 P0 的 runnext 取出 G9，让它沿用当前时间片的剩余时间。这里没有创建新线程。',
    'runqget', 7178);

  p0.running = p0.queue.shift()!;
  record('取出队首的 G4',
    'G9 结束，runnext 已空。这次没有优先检查全局队列，M0 从本地队首取出 G4。',
    'runqget', 7190);

  p0.running = p0.queue.shift()!;
  record('本地队列清空',
    'G4 结束，G3 开始运行。现在 P0 的本地队列空了。假设 G2 还在运行，G3 结束后 M0 去哪里找工作？',
    'findRunnable', 3457);

  p0.running = state.global.shift()!;
  p0.queue.push(state.global.shift()!);
  record('从全局队列取一批 G',
    'G3 结束。全局有 2 个 G，运行时有 2 个 P。这次 M0 取出两项，执行 G7，G8 留在本地排队。',
    'globrunqgetbatch', 6899);
  return frames;
}

function steal(count: number) {
  const queue = Array.from({ length: count }, (_, i) => i + 3);
  const { p0, p1, frames, record } = simulation(queue, []);
  record('工作集中在 P0',
    'P0 有 ' + count + ' 个 G 在本地排队，P1 的队列为空。试着改变初始队列长度，观察窃取数量。',
    'findRunnable', 3377);

  p1.running = null;
  record('M1 开始找工作',
    'G2 结束。M1 仍持有 P1。本地和全局都没有就绪任务，网络轮询也没有带来新任务。这里假设 M1 进入了窃取路径。',
    'stealWork', 3816);

  // runqgrab 从队首取 n - n/2 个，runqsteal 直接返回这批中的最后一个。
  const batch = p0.queue.splice(0, Math.ceil(count / 2));
  p1.running = batch.pop()!;
  p1.queue = batch;
  record('从 P0 窃取 ' + (batch.length + 1) + ' 个 G',
    '从 P0 的普通队列头部取一半，奇数向上取整。M1 直接执行这批最后的 G' + p1.running +
    '，其余放进 P1 的本地队列。正在运行的 G1 不受影响。',
    'runqsteal', 7297);

  const previous = p1.running;
  p1.running = p1.queue.shift()!;
  record('继续执行窃取来的 G',
    'G' + previous + ' 结束。M1 在自己的本地队列就能找到 G3，无需再次窃取。运行时会以随机化的顺序尝试其他 P。',
    'runqget', 7178);
  return frames;
}

function channel() {
  const { p0, p1, state, frames, record } = simulation([3], [4]);
  record('G1 准备接收数据',
    'G1 即将从无缓冲的 Channel 接收数据。此时还没有发送方，G2 稍后才会发送。',
    'chanrecv', 524, 'chan.go');

  state.waiting = p0.running;
  p0.running = null;
  record('G1 挂起等待',
    'G1 进入 Channel 的接收等待队列，状态变为 waiting。M0 不必随它阻塞，仍持有 P0，可以调度别的 G。',
    'park_m', 4229);

  p0.running = p0.queue.shift()!;
  record('M0 转去运行 G3',
    'M0 从 P0 的本地队列取出 G3。G1 等待消息期间，两个线程仍然都能执行用户 Go 代码。',
    'execute', 3336);

  p1.next = state.waiting;
  state.waiting = null;
  record('G2 发送并唤醒 G1',
    'G2 把数据交给等待的 G1。G1 恢复就绪，这次被放进发送方所在 P1 的 runnext。此时 G2 仍在运行。',
    'goready', 479);

  p1.running = p1.next;
  p1.next = null;
  record('G1 在 M1 上恢复',
    'G2 结束，M1 取出 G1，继续完成接收。没有绑定线程时，同一个 G 在挂起前后可以由不同的 M 执行。',
    'runqget', 7178);
  return frames;
}

function syscall() {
  const { p0, state, frames, record } = simulation([3], [4]);
  record('G1 即将进入系统调用',
    '这次选择运行时已知会阻塞的 entersyscallblock 路径。普通短系统调用可能很快取回原 P，并非每次都立刻交接。',
    'entersyscallblock', 4724);

  state.syscall = { thread: p0.thread, g: p0.running! };
  p0.running = null;
  p0.thread = 2;
  record('M0 阻塞，P0 交接',
    'G1 随 M0 留在系统调用中。P0 已交还运行时，因为还有本地任务，这里由另一个线程 M2 接手 P0。',
    'handoffp', 3136);

  p0.running = p0.queue.shift()!;
  record('M2 取出 G3',
    'P0 的本地队列随 P 保留。M2 拿到 P0 后可以运行 G3。现在图中有三个 M，但只有两个 P 在支持用户 Go 代码运行。',
    'startm', 3040);

  state.global.push(state.syscall.g);
  state.syscall = null;
  record('系统调用返回',
    'M0 没有拿到可用的 P。这里 G1 转为就绪，进入全局队列，M0 暂停工作。如果能拿到 P，G1 也可以直接恢复。',
    'exitsyscall0', 4965);

  p0.running = state.global.shift()!;
  record('G1 在 M2 上继续',
    'G3 结束，P0 的本地队列为空。M2 从全局队列取出 G1。线程可以更换，执行用户 Go 代码时仍需持有 P。',
    'findRunnable', 3462);
  return frames;
}

function preemption() {
  const { p0, state, frames, record } = simulation([3], [4]);
  record('G1 长时间占用 P0',
    'G1 在进行密集计算，G3 在队列中等待。这里演示支持异步抢占的平台上，一次普通调度抢占的过程。',
    'retake', 6392);

  state.preempt = true;
  record('sysmon 请求抢占',
    '监控线程发现 P0 的调度计数长时间没变，发出抢占请求。源码中的 10 ms 是判断阈值，不能保证 G 每隔 10 ms 就切换。',
    'retake', 6419);

  state.preempt = false;
  state.global.push(p0.running!);
  p0.running = null;
  record('在安全点让出执行权',
    '这次请求在异步安全点生效。G1 保留执行进度，转为就绪并进入全局队列。它还没执行完，也没有在等 I/O。',
    'gopreempt_m', 4330);

  p0.running = p0.queue.shift()!;
  record('G3 获得执行机会',
    'M0 继续持有 P0。这次没有触发全局公平性检查，M0 从本地取出 G3 执行。',
    'findRunnable', 3431);

  p0.running = state.global.shift()!;
  record('恢复 G1 的计算',
    'G3 结束，M0 在全局队列找到 G1，从先前暂停的位置继续执行。真实运行中，其他 M 也可能先取走 G1。',
    'execute', 3336);
  return frames;
}

export const scenarios = [
  { id: 'basic', name: '基础调度', build: basic },
  { id: 'steal', name: '工作窃取', build: steal },
  { id: 'channel', name: '通道阻塞', build: channel },
  { id: 'syscall', name: '系统调用', build: syscall },
  { id: 'preempt', name: '抢占调度', build: preemption },
];
