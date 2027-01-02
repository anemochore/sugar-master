const $ = id => document.getElementById(id);
const names = ["원본", "다이내믹 EQ", "위너 필터", "주파수별 차감", "일반 EQ"];
const ranges = ["1:46.318–1:52.318", "1:52.544–1:58.544"];
const key = "sugar.nachhall.pairs.v5";
if (new URLSearchParams(location.search).get("dev") === "1") {
  document.querySelectorAll(".home").forEach(link => link.href = "../src/ui/");
}
function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
function fresh() {
  const [a,b,c,d] = shuffle([1,2,3,4]);
  const first = shuffle([[[a,b],[c,d]], [[a,c],[b,d]], [[a,d],[b,c]]]).flatMap(shuffle).map(shuffle);
  const second = shuffle(first.map(([x,y]) => [y,x]));
  if (second[0].includes(first[5][0]) && second[0].includes(first[5][1])) second.reverse();
  return { pairs:first.concat(second), votes:[], rest:false };
}
function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (data?.pairs?.length === 12 && Array.isArray(data.votes) && data.votes.length <= 12 &&
      data.votes.every(v => [0,1,2].includes(v)) &&
      data.pairs.every(([a,b]) => a !== b && [a,b].every(i => [1,2,3,4].includes(i))) &&
      new Set(data.pairs.map(pair => pair.join())).size === 12 &&
      new Set(data.pairs.slice(0,6).map(pair => pair.slice().sort().join())).size === 6) return data;
  } catch { /* Private mode can block storage. */ }
  return fresh();
}
let state = restore(), heard = [false,false], resultText = "";
const finished = () => state.votes.length === 12;
const section = () => finished() ? +$("clip").value : Math.floor(state.votes.length / 6);
const controls = () => finished() ? [...$("review").children] : [$("a"), $("b")];
function persist() {
  try {
    localStorage.setItem(key, JSON.stringify(state));
    $("save").textContent = "이 브라우저에 저장됨 / " + state.votes.length + "쌍 완료";
    $("restNote").textContent = "같은 브라우저에서 이 페이지를 다시 열면 이어서 들을 수 있어.";
  } catch {
    $("save").textContent = "기록을 저장할 수 없어. 이어서 들으려면 탭을 열어 둬.";
    $("restNote").textContent = "탭을 열어 두면 여기서 계속할 수 있어.";
  }
}
const bank = new Map();
const peaks = [];
let ctx, sources = [], gains = [], active = -1, epoch = 0, start = 0, timer, frame;
function audio(clip, method, decoder = ctx) {
  const url = "./audio/" + clip + "-" + method + ".wav?v=13";
  if (!bank.has(url)) bank.set(url, fetch(url).then(async response => {
    if (!response.ok) throw Error(response.status);
    return decoder.decodeAudioData(await response.arrayBuffer());
  }).catch(error => { bank.delete(url); throw error; }));
  return bank.get(url);
}
function waveform(buffer) {
  const x = buffer.getChannelData(0);
  return Array.from({length:150}, (_, i) => {
    let p = 0;
    for (let j = Math.floor(i*x.length/150); j < (i+1)*x.length/150; j++) p = Math.max(p,Math.abs(x[j]));
    return Math.max(3,52*Math.sqrt(p));
  });
}
// Show the same original waveform for both sides, including before first play.
async function prepareWaveform(clip) {
  if (peaks[clip] || state.rest || location.protocol === "file:") return;
  try {
    const decoder = new OfflineAudioContext(2, 1, 48000);
    peaks[clip] = waveform(await audio(clip, 0, decoder));
    if (section() === clip && active < 0) draw();
  } catch { /* Playback retries and displays an error if the sample is unavailable. */ }
}
function draw(t = 0) {
  const g = $("seek").getContext("2d");
  g.clearRect(0,0,1200,112);
  for (let i = 0; i < 150; i++) {
    const h = peaks[section()]?.[i] ?? 3;
    g.fillStyle = i/150 < t/6 ? "#a8eac3" : "#547c78";
    g.fillRect(i*8,56-h,5,h*2);
  }
  $("clock").textContent = t.toFixed(1) + " / 6.0 s";
}
function animate() {
  const elapsed = Math.max(0,ctx.currentTime-start);
  draw(finished() ? elapsed % 6 : Math.min(6,elapsed));
  frame = requestAnimationFrame(animate);
}
function stop() {
  epoch++;
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  active = -1;
  for (const source of sources) {
    source.onended = null;
    source.stop();
    source.disconnect();
  }
  sources = [];
  gains = [];
  for (const button of document.querySelectorAll("#blind button, #review button")) {
    button.classList.remove("on");
    button.setAttribute("aria-pressed", "false");
  }
  $("playing").textContent = "재생 대기";
  draw();
}
function ready() {
  const [a,b] = heard;
  for (const id of ["va","vb","tie"]) $(id).disabled = !(a && b);
  $("hint").textContent = a && b ? "A와 B가 구분되지 않거나 둘 다 비슷하게 좋으면 ‘비슷해’를 골라." :
    a ? "B도 들어 봐." : b ? "A도 들어 봐." : "A와 B를 한 번씩 들어 봐.";
}
async function play(i) {
  const mark = ++epoch;
  $("err").textContent = "";
  try {
    ctx ??= new AudioContext();
    await ctx.resume();
    if (mark !== epoch) return;
    if (!sources.length) {
      $("playing").textContent = "불러오는 중";
      const clip = section();
      const methods = finished() ? names.map((_,j) => j) : [0,...state.pairs[state.votes.length]];
      const buffers = await Promise.all(methods.map(m => audio(clip,m)));
      if (mark !== epoch) return;
      peaks[clip] ??= waveform(buffers[0]);
      start = ctx.currentTime + .035;
      for (const buffer of finished() ? buffers : buffers.slice(1)) {
        const s = ctx.createBufferSource(), v = ctx.createGain();
        s.buffer = buffer;
        s.loop = finished();
        v.gain.value = 0;
        s.connect(v).connect(ctx.destination);
        sources.push(s);
        gains.push(v);
      }
      sources[0].onended = stop;
      for (const s of sources) s.start(start);
    }
    const now = Math.max(ctx.currentTime,start);
    gains.forEach((v,j) => {
      const g = v.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value,now);
      g.linearRampToValueAtTime(i === j ? 1 : 0,now+.016);
    });
    active = i;
    controls().forEach((button,j) => {
      button.classList.toggle("on",i === j);
      button.setAttribute("aria-pressed", String(i === j));
    });
    $("playing").textContent = (finished() ? names[i] : i ? "B" : "A") + " 재생 중";
    cancelAnimationFrame(frame);
    animate();
    clearTimeout(timer);
    if (!finished()) timer = setTimeout(() => {
      if (mark === epoch && active === i && ctx.currentTime-now >= .3) {
        heard[i] = true;
        ready();
      }
    },450);
  } catch {
    if (mark !== epoch) return;
    stop();
    $("err").textContent = location.protocol === "file:" ?
      "음원을 불러오려면 웹 서버에서 테스트 페이지를 열어 줘." : "음원을 불러오지 못했어. 연결을 확인한 뒤 다시 눌러 봐.";
  }
}
function results() {
  const rows = names.slice(1).map((name,i) => ({name,id:i+1,w:0,t:0,l:0,clips:[0,0]}));
  const history = state.pairs.map(([a,b],j) => {
    const v = state.votes[j], clip = Math.floor(j/6);
    const win = v ? b : a, lose = v ? a : b;
    if (v === 2) {
      rows[a-1].t++;
      rows[b-1].t++;
    } else {
      rows[win-1].w++;
      rows[win-1].clips[clip]++;
      rows[lose-1].l++;
    }
    return "구간 " + (clip+1) + " / A " + names[a] + " / B " + names[b] + " → " + (v === 2 ? "비슷함" : names[win]);
  });
  function lead(count) {
    const max = Math.max(...rows.map(count));
    if (!max) return "모두 비슷함";
    const group = rows.filter(r => count(r) === max);
    return (group.length === 4 ? "네 방식 모두" : group.map(r => r.name).join(", ")) +
      (group.length > 1 ? " 각 " : " ") + max + "회";
  }
  $("scoreline").textContent = "이번에 가장 자주 고른 방식 / " + lead(r => r.w);
  if (state.votes.every(v => v === 2)) $("scoreline").textContent = "12쌍 모두 비슷하게 들렸어.";
  const summary = ranges.map((_,i) => "구간 " + (i+1) + " 최다 선택 / " + lead(r => r.clips[i]));
  let same = 0, split = 0;
  for (let i = 0; i < 6; i++) {
    const [a,b] = state.pairs[i];
    const j = state.pairs.findIndex(([x,y]) => x === b && y === a);
    if (state.votes[i] === 2 || state.votes[j] === 2) continue;
    if (state.votes[i] !== state.votes[j]) same++;
    else split++;
  }
  summary.push("여섯 조합 중 두 번 모두 같은 방식 선택 " + same + "쌍 / 선택이 바뀜 " +
    split + "쌍 / 한 번 이상 비슷함 " + (6-same-split) + "쌍");
  $("byClip").textContent = summary.join("\n");
  rows.sort((a,b) => b.w - a.w);
  $("rank").replaceChildren(...rows.map(r => {
    const tr = document.createElement("tr");
    for (const value of [r.name,r.w,r.t,r.l]) tr.insertCell().textContent = value;
    return tr;
  }));
  $("reveal").replaceChildren(...history.map(line => {
    const li = document.createElement("li");
    li.textContent = line;
    return li;
  }));
  resultText = ["Nachhall / 고역 질감 비교 / 12쌍", ...ranges, $("scoreline").textContent,
    "방식 / 선택 / 비슷함 / 미선택", ...rows.map(r => [r.name,r.w,r.t,r.l].join(" / ")),
    ...summary, ...history.map((line,i) => (i+1)+". "+line)].join("\n");
}
function render() {
  stop();
  $("err").textContent = "";
  const n = state.votes.length;
  $("step").textContent = finished() ? "비교 완료" : "비교 " + (n+1) + " / 12";
  $("steps").replaceChildren(...state.pairs.map((_,i) => {
    const dot = document.createElement("i");
    dot.className = i < n ? "done" : i === n ? "now" : "";
    return dot;
  }));
  $("range").textContent = "구간 " + (section()+1) + " / " + ranges[section()];
  $("work").hidden = state.rest;
  $("rest").hidden = !state.rest;
  $("results").hidden = !finished();
  $("vote").hidden = $("pause").hidden = finished();
  $("blind").hidden = $("blindHint").hidden = finished();
  $("review").hidden = $("reviewHint").hidden = !finished();
  if (finished()) {
    $("download").href = "./audio/" + section() + "-original.wav";
    $("download").download = "Nachhall-" + ranges[section()].replaceAll(":", "-") + ".wav";
    $("download").textContent = "구간 " + (section()+1) + " 원본 WAV 받기";
  }
  $("back").hidden = !n || finished();
  $("copy").textContent = "결과 복사";
  $("copytext").hidden = true;
  prepareWaveform(section());
  if (finished()) results();
  else ready();
  persist();
}
function vote(v) {
  if (finished() || !heard.every(Boolean)) return;
  state.votes.push(v);
  heard = [false,false];
  render();
  if (finished()) $("results").scrollIntoView({block:"start"});
}
names.forEach((name,i) => {
  const button = document.createElement("button");
  button.textContent = "▶ " + name;
  button.onclick = () => play(i);
  $("review").append(button);
});
$("a").onclick = () => play(0);
$("b").onclick = () => play(1);
$("stop").onclick = stop;
$("va").onclick = () => vote(0);
$("vb").onclick = () => vote(1);
$("tie").onclick = () => vote(2);
$("clip").onchange = render;
$("back").onclick = () => { state.votes.pop(); heard = [false,false]; render(); };
$("pause").onclick = () => { state.rest = true; render(); };
$("resume").onclick = () => { state.rest = false; render(); };
$("reset").onclick = () => {
  if (confirm("기록을 지우고 새 순서로 시작할까?")) {
    state = fresh();
    heard = [false,false];
    render();
  }
};
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(resultText);
    $("copy").textContent = "복사했어";
  } catch {
    const t = $("copytext");
    t.value = resultText;
    t.hidden = false;
    t.select();
  }
};
window.onpagehide = stop;
document.onvisibilitychange = () => { if (document.hidden) stop(); };
render();
