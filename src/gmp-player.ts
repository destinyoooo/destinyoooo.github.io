import { scenarios } from './gmp';

const root = document.querySelector<HTMLElement>('.gmp')!;
const buttons = root.querySelectorAll<HTMLButtonElement>('.scenarios button');
const lanes = root.querySelectorAll<HTMLElement>('.lane');
const queueLength = root.querySelector<HTMLSelectElement>('#length')!;
const speed = root.querySelector<HTMLSelectElement>('#speed')!;
const progress = root.querySelector<HTMLInputElement>('#progress')!;
const play = root.querySelector<HTMLButtonElement>('#play')!;
const back = root.querySelector<HTMLButtonElement>('#back')!;
const forward = root.querySelector<HTMLButtonElement>('#forward')!;
const steps = root.querySelector('ol')!;
const description = root.querySelector<HTMLElement>('.step-description')!;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let scene = scenarios[0];
let frames: ReturnType<typeof scene.build>;
let index = 0;
let timer: number | undefined;

function fill(slot: Element, ids: number[]) {
  slot.replaceChildren(...ids.map(id => {
    const token = document.createElement('span');
    token.className = 'task';
    token.dataset.g = String(id);
    token.textContent = 'G' + id;
    return token;
  }));
}

function draw(animate: boolean) {
  const { state, title, detail, fn, source } = frames[index];
  // 用同一个 G 在前后快照中的实际坐标做位移，布局变化时也能追踪任务。
  const positions = new Map<string, DOMRect>();
  if (animate && !reducedMotion.matches) {
    root.querySelectorAll<HTMLElement>('.task').forEach(token => {
      positions.set(token.dataset.g!, token.getBoundingClientRect());
    });
  }

  fill(root.querySelector('#global-queue')!, state.global);
  let ready = state.global.length;
  let running = 0;
  state.processors.forEach((p, i) => {
    const lane = lanes[i];
    lane.querySelector('.thread strong')!.textContent = 'M' + p.thread;
    lane.classList.toggle('searching', p.running === null);
    const requested = i === 0 && state.preempt;
    lane.classList.toggle('preempt', requested);
    lane.querySelector('.processor .unit span')!.textContent = requested ? '请求抢占' : '逻辑处理器';
    fill(lane.querySelector('.next-g')!, p.next === null ? [] : [p.next]);
    fill(lane.querySelector('.local')!, p.queue);
    fill(lane.querySelector('.executing .slots')!, p.running === null ? [] : [p.running]);
    ready += p.queue.length + Number(p.next !== null);
    running += Number(p.running !== null);
  });

  const blocked = state.syscall?.g ?? state.waiting;
  fill(root.querySelector('#blocked-g')!, blocked === null ? [] : [blocked]);
  root.querySelector('#blocked-label')!.textContent = state.syscall
    ? 'M' + state.syscall.thread + ' 系统调用'
    : scene.id === 'syscall' ? '系统调用' : '通道等待';
  root.querySelector('#ready-count')!.textContent = String(ready);
  root.querySelector('#run-count')!.textContent = String(running);
  root.querySelector('#wait-count')!.textContent =
    (scene.id === 'syscall' ? '系统调用 ' : '等待 ') + Number(blocked !== null);

  Array.from(steps.children).forEach((item, i) => {
    const button = item.querySelector('button')!;
    button.setAttribute('aria-current', i === index ? 'step' : 'false');
    if (i === index) item.append(description);
  });
  description.querySelector('p')!.textContent = detail;
  description.querySelector('a')!.href = source;
  description.querySelector('code')!.textContent = fn + '()';
  root.querySelector('#position')!.textContent = (index + 1) + ' / ' + frames.length;
  back.disabled = index === 0;
  forward.disabled = index === frames.length - 1;
  progress.value = String(index + 1);
  progress.setAttribute('aria-valuetext', '第 ' + (index + 1) + ' 步，' + title);
  progress.style.setProperty('--progress', (index / (frames.length - 1)) * 100 + '%');

  if (positions.size) {
    root.querySelectorAll<HTMLElement>('.task').forEach(token => {
      const old = positions.get(token.dataset.g!);
      const now = token.getBoundingClientRect();
      if (old && old.x === now.x && old.y === now.y) return;
      const start = old ? 'translate(' + (old.x - now.x) + 'px,' + (old.y - now.y) + 'px)' : 'scale(.45)';
      token.animate([
        { transform: start, opacity: old ? 1 : 0, zIndex: 1 },
        { transform: 'none', opacity: 1, zIndex: 1 },
      ], { duration: 520, easing: 'cubic-bezier(.25,.75,.25,1)' });
    });
  }
}

function setPlaying(playing: boolean) {
  window.clearTimeout(timer);
  timer = undefined;
  play.classList.toggle('playing', playing);
  play.querySelector('span')!.textContent = playing ? '暂停' : forward.disabled ? '重播' : '播放';
  if (playing) {
    timer = window.setTimeout(() => {
      index++;
      draw(true);
      setPlaying(!forward.disabled);
    }, 4500 / Number(speed.value));
  }
}

function seek(target: number) {
  index = target;
  draw(true);
  setPlaying(false);
}

function selectScene(i: number) {
  scene = scenarios[i];
  frames = scene.build(Number(queueLength.value));
  index = 0;
  buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(j === i)));
  const config = root.querySelector<HTMLElement>('#queue-config')!;
  const blocked = root.querySelector<HTMLElement>('#blocked')!;
  config.hidden = scene.id !== 'steal';
  blocked.hidden = scene.id !== 'channel' && scene.id !== 'syscall';
  root.querySelector('.diagram')!.classList.toggle('single', config.hidden && blocked.hidden);
  progress.max = String(frames.length);
  steps.replaceChildren(...frames.map(({ title }, j) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.dataset.step = String(j + 1);
    button.textContent = title;
    button.addEventListener('click', () => seek(j));
    item.append(button);
    return item;
  }));
  draw(false);
  setPlaying(false);
}

buttons.forEach((button, i) => button.addEventListener('click', () => selectScene(i)));
queueLength.addEventListener('change', () => selectScene(scenarios.indexOf(scene)));
back.addEventListener('click', () => seek(index - 1));
forward.addEventListener('click', () => seek(index + 1));
root.querySelector('#reset')!.addEventListener('click', () => seek(0));
progress.addEventListener('input', () => seek(progress.valueAsNumber - 1));
play.addEventListener('click', () => {
  if (forward.disabled) seek(0);
  setPlaying(timer === undefined);
});
speed.addEventListener('change', () => setPlaying(timer !== undefined));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) setPlaying(false);
});

selectScene(0);
