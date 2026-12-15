# JS 在线运行器：从零到进阶

这份教程从头讲一个「在浏览器里写 JS、点一下就能看到输出」的工具是怎么搭起来的。
所有代码都取自本项目的 `index.html`，不是示意性伪代码。

---

## 开篇：先看清全貌

### 成品是什么

一个 HTML 文件，打开就是一个深色代码编辑器，左边写代码、下面看输出。不装 Node、不跑构建、没有 `package.json`，双击或者起个本地静态服务就能用。

最终具备的能力：

| 能力 | 说明 |
| --- | --- |
| 编辑 | CodeMirror 5，行号、自动补括号、Tab 缩进、`Ctrl-/` 注释 |
| 运行 | 代码在独立的 `Worker` 里执行，输出回流到页面；死循环保护可选，开启时能指出卡住的循环行号 |
| 补全 | 全局对象 + 本文档自己声明的变量/函数/参数 + 对象与类成员 + Date 等内建实例成员 |
| 格式化 | Prettier（babel 解析器），按 2 空格、加分号、双引号重排 |
| 设置 | 编辑器字号、控制台字号、自动运行开关、死循环保护开关、深浅主题、导入/导出 .js |
| 细节 | 深浅两套配色、自定义滚动条、手机窄屏布局、清空二次确认 |

### 一次「运行」到底发生了什么

先把这条链路记住，后面每章都是在这条链上加东西：

```
你敲键盘
   │
   ▼
CodeMirror（#cm-editor 里的那个编辑器实例）
   │  editor.getValue() 拿到整段字符串
   ▼
JR.run()
   │  开启死循环保护时，先用 acorn 给每个循环体插一句 __jrCheck(行号)
   │  然后新建一个 Worker，把代码交给它执行
   ▼
Worker 内部（独立线程）
   │  console.log 被替换过：先 postMessage 给主线程，再调用原生 log
   │  带插桩时，某行循环累计执行超过 1 秒就抛出，外层 catch 报出行号
   ▼
主线程
   │  worker.onmessage → JR.log('[log] ' + 文本)
   │  保护关闭时：超过 5 秒 → 只提示「可能是死循环，请检查代码是否有误」，不终止
   ▼
#console 容器末尾追加一行，并滚到底部
```

（第 2 章先按 iframe 讲，因为那条路更直观；2.6 会说明为什么最终换成了 Worker，以及死循环是怎么定位到行的。）

补全和格式化走的是另外两条独立链路：

- **补全**：`inputRead` 事件 → 判断触发字符 → `cm.showHint()` → 我们注册的 hint 函数合并「默认候选 + 自己收集的名字 + 成员表」
- **格式化**：点「格式化」→ `prettier.format(代码, {parser:'babel', plugins:[...]})` → `editor.setValue(结果)` → 还原滚动位置与光标（见 11.5）

### 文件结构

```
js-runner/
├── index.html            ← 页面骨架：HTML 结构 + 脚本引用（292 行）
├── css/
│   └── style.css         ← 全部样式：暗色/亮色主题、弹窗、浮层、移动端 @media、滚动条
├── js/                   ← 按功能拆分的 10 个脚本，普通 <script defer> 按顺序加载
│   ├── core.js           ← 常量、JR.state、文件名工具
│   ├── console.js        ← 控制台输出区
│   ├── runner.js         ← Worker 执行、循环插桩（死循环定位）、5 秒提示、自动运行防抖
│   ├── editor.js         ← CodeMirror 初始化、内容持久化、折叠快捷键、末尾留白
│   ├── hint.js           ← 补全触发、声明名收集、成员提示
│   ├── blockhi.js        ← 左侧竖线标出光标所在块
│   ├── settings.js       ← 设置弹窗、主题、字号、导入导出、清空确认
│   ├── outline.js        ← 函数大纲：语法树取函数、浮层渲染、跳转
│   ├── format.js         ← Prettier 加载与格式化
│   └── main.js           ← 初始化编排
├── lib/                  ← 本地化的第三方依赖
│   ├── codemirror/       ← CodeMirror 5 核心、模式、插件、主题（10 个文件）
│   └── acorn/            ← 标准版与容错版解析器（2 个文件）
├── examples/
│   └── lazy-load/        ← 第 12 章的按需加载对照版本
├── TUTORIAL.md           ← 本文档
├── README.md             ← 功能与使用说明
└── imgs/                 ← 截图
```

拆分前 `index.html` 是 1305 行（内联 `<style>` 420 行 + 一个 `<script type="module">` 758 行）。拆完后：

1. `index.html` 只剩 HTML 结构和引用：`<link href="css/style.css">` + 10 个 `<script defer src="js/…">`
2. 样式全在 `css/style.css`，业务逻辑按功能分到 `js/` 下 10 个文件
3. 每个 JS 文件都是一个 IIFE，只往 `window.JR` 上挂东西，互相之间靠这个命名空间通信，加载顺序 core → console → runner → editor → hint → blockhi → settings → outline → format → main

为什么用普通 `<script defer>` 而不是继续用 `<script type="module">`：`file://` 双击打开时 module 脚本会因为 origin 为 `null` 被 CORS 拦掉，整页脚本都不执行；普通脚本没有这个限制，实测双击场景下编辑器、补全、格式化全部正常。

### 外部依赖

编辑器相关的依赖已经下载到项目的 `lib/` 目录，`index.html` 用相对路径引用，不联网也能打开：

```
lib/codemirror/           CodeMirror 5.65.16
  codemirror.js, codemirror.css
  javascript.js           语法高亮与 JS 模式
  monokai.css             深色主题
  show-hint.js, show-hint.css, javascript-hint.js
  closebrackets.js        自动补括号
  comment.js              Ctrl-/ 注释

lib/acorn/
  acorn.js                标准 JS 解析器
  acorn-loose.js          容错版，残码也能解析
```

只有 Prettier 还走 CDN（三个 `.mjs`，约 1.5MB）。它没有写在静态 `import` 里，而是页面空闲时在后台加载——这样断网或 CDN 挂掉时，丢的只是「格式化」，编辑器和运行照常可用。原因见第 12 章。

### 怎么读这份教程

每章对应一个能跑起来的中间版本（下面叫 v0、v1……）。建议按顺序看：每章都从前一章的某个「不够用」开始，讲清楚为什么不够、怎么改、改完怎么验证。

代码片段和 `index.html` 一致，可以对照着看。章节末尾有「验证」一节，照着操作就能确认自己那版是对的。

### 章节与提交历史对照

| 章 | 内容 | 对应提交 |
| --- | --- | --- |
| 1 | 最小运行器 | initial: js-runner |
| 2 | 隔离执行环境 | （同批） |
| 3 | 接入 CodeMirror | 修改编辑器样式 |
| 4 | 输出面板 | 控制台打印数组/普通对象 |
| 5 | 持久化与首次进入 | 首次进入默认代码改为提示文案… |
| 6 | 界面结构 | 添加设置弹窗… / 清空按钮增加二次确认弹窗 |
| 7 | 字号与主题 | 设置面板增加编辑器与控制台字号设置 |
| 8 | 补全第一级 | 修复输入标点时误弹代码提示 / 修复输入数字时误弹补全提示 |
| 9 | 补全第二级 | 补全支持当前文件内声明的变量和函数 / 引入 acorn 解析… |
| 10 | 补全第三级 | 补全支持对象与类实例的成员提示 / 支持 Date、数组等内建实例的成员提示 |
| 11 | 格式化 | initial: js-runner（初版就有） |
| 12 | 性能 | 无提交，只有测量与方案分析 |
| 13 | 适配与细节 | 添加移动端窄屏适配 / 滚动条改为自定义样式… |
| 14 | 看清代码块范围 | 文档补充：光标所在块用左侧竖线标出 |
| 15 | 代码折叠 | 行号右侧加折叠槽，支持按块收起 / 展开 |
| 16 | 末尾留白 | 编辑器底部留出可滚动的空白，折叠时视野不跳 |
| 17 | 函数大纲 | 工具栏加函数大纲浮层，用语法树列出函数并跳转 |

---

## 第 1 章 · 最小运行器：一个输入框加一个按钮

**本章目标**：让「写代码 → 看到结果」这件事先跑通，不追求好看。
**产出**：v1。

### 1.1 先想清楚「运行」是什么意思

浏览器自带 JS 引擎，写好的一段代码要么是被页面的 `<script>` 执行，要么是在某个时机被显式调用。要做一个「用户随手写、随时跑」的工具，就要在运行时把一段字符串变成可执行的代码。

两种常见做法：

```js
// 做法一：eval
eval('console.log(1 + 1)');

// 做法二：Function 构造器
new Function('console.log(1 + 1)')();
```

两者都能执行字符串，区别在于作用域：

- `eval` 在**调用它的那个作用域**里执行，能读写外部变量，也能往外部作用域里塞新变量
- `new Function` 体在**全局作用域**里执行，拿不到外层的局部变量

对运行器来说，`new Function` 更好预测：用户代码不会意外改到我们页面的局部变量。

### 1.2 最小可用的三件套

```html
<textarea id="code">console.log("hello")</textarea>
<button id="run">运行</button>
<div id="console"></div>
```

```js
document.getElementById("run").onclick = () => {
  let out = "";
  const fakeLog = (...args) => { out += args.join(" ") + "\n"; };
  try {
    new Function("console", "console.log(arguments[0])")(fakeLog);
  } catch (e) {
    out += "[error] " + e.message;
  }
  document.getElementById("console").textContent += out;
};
```

这里第一次出现了「替换 `console`」的思路：不直接让用户代码写页面，而是给它一个自己的 `console`，把输出收集起来再统一显示。这个思路会一直用到最后。

### 1.3 为什么这一步不算完成

跑起来之后问题立刻暴露：

```js
// 用户写这段
while (true) {}
```

页面直接卡死，连关都关不掉——代码和页面是**同一个线程、同一个环境**。

再试：

```js
var a = 1;      // 污染了页面的全局变量
console.log = 1; // 把页面的 console 整个覆盖掉
window.location = "https://example.com"; // 页面被跳走
```

结论：只要用户代码和我们共享一个环境，就永远不安全、不稳定。

### 验证

1. 写 `console.log("hello")`，点运行，控制台出现 `hello`
2. 写 `throw new Error("boom")`，点运行，控制台出现 `[error] boom`
3. 写 `while(true){}`，点运行 —— 页面卡死。**这是本章要记住的现象**

### 本章 checkpoint

- 知道 `eval` 与 `new Function` 在作用域上的差别
- 知道运行器可以被用户代码搞坏，以及为什么会坏

---

## 第 2 章 · 隔离：把代码关进 iframe

**本章目标**：让用户代码跑在一个独立环境里，卡死不影响我们的页面。
**前置**：第 1 章那个会卡死的版本。
**产出**：v2。

### 2.1 iframe 和 sandbox

```js
iframe = document.createElement('iframe');
iframe.sandbox = "allow-scripts";   // 只允许执行脚本，其它一律禁止
iframe.style.display = 'none';
document.body.appendChild(iframe);
```

`sandbox` 属性的作用是「默认全禁，逐个放行」。只给 `allow-scripts` 时，iframe 里的代码：

- 可以执行 JS
- 不能访问父页面的 DOM、变量
- 不能读 cookie、localStorage（它是独立源）
- 不能弹窗、不能提交表单

一件容易踩的事：**不要同时加 `allow-same-origin`**。两个属性一起用，iframe 就获得了和父页面相同的源，等于自己把隔离拆了。

### 2.2 用 srcdoc 塞代码

不写 iframe 的 `src`，而是直接把一段完整 HTML 作为字符串赋给 `srcdoc`：

```js
const code = editor.getValue();
const html = `
<!DOCTYPE html>
<html>
<body>
<script>
  // 这里是拦截器，固定不变
  ${code}
<\/script>
</body>
</html>
`;
iframe.srcdoc = html;
```

注意结尾的 `<\/script>`：这段 HTML 自己也写在 JS 的模板字符串里，直接写 `</script>` 会让外层脚本提前结束，把 `<\/script>` 转义一下才对。

### 2.3 把输出传回父页面

iframe 里没有我们的 `#console`，所以要跨窗口通信：

```js
// iframe 内部
const oldLog = console.log;
console.log = function(...args) {
  window.parent.postMessage({ type: 'log', data: args.join(' ') }, '*');
  oldLog.apply(console, args);   // 原生输出保留，DevTools 里也能看到
};

// 父页面
window.addEventListener('message', (e) => {
  if (e.data.type === 'log') {
    appendLog('[log] ' + e.data.data);
  }
});
```

调用顺序值得留意：先 `postMessage`，再调原生 `oldLog`。这样不管父页面那边怎么处理，原生 DevTools 里总有完整记录，出问题时有对照。

### 2.4 错误也要捞回来

iframe 里的异常，父页面看不见，得自己监听：

```js
window.onerror = function(msg, url, line, col, err) {
  window.parent.postMessage({ type: 'error', data: msg + ' 行号:' + line }, '*');
};
```

`sandbox` 导致 iframe 的报错不会冒到父页面，`onerror` 是唯一出口。

### 2.5 每次运行都新建 iframe

```js
function runCode() {
  if (iframe) iframe.remove();     // 上一个直接扔掉
  iframe = document.createElement('iframe');
  ...
  iframe.srcdoc = html;
}
```

不 `remove` 就会上一次留一个空壳，跑十次挂十个 iframe。

`remove()` 还有个副作用，很实用：**上次的定时器、事件监听、全局变量全部随环境销毁**。用户代码里写了 `setInterval`，重跑一次就自动清干净了，不用自己管。

### 验证

1. 写 `console.log("a", 1)`：主页面控制台出现 `[log] a 1`
2. 写 `throw new Error("boom")`：出现 `[error] ... 行号:5`
3. 写 `var a = 1` 运行后再写 `console.log(typeof a)` 运行：第二次是 `undefined`，说明每次都是干净环境
4. 写 `while(true){}` 点运行：**页面会整个卡死**——不是 bug，是下一节要解决的问题

### 2.6 后来发现的问题：iframe 挡不住死循环，怎么办

`while(true){}` 一跑，编辑器、控制台、按钮全都没反应，浏览器连一次重绘都做不了，更不可能弹出提示。

根因不在 iframe 的沙箱能力，而在**线程**：`srcdoc` 出来的 iframe 和父页面共用同一个主线程（`sandbox` 只隔离源，不隔离线程）。死循环把主线程占住，页面自然一起僵住。加多少提示文案都没用——提示画不出来。

#### 第一步：把执行搬到独立线程

```js
if (JR.state.worker) JR.state.worker.terminate();   // 上一轮直接掐掉

const worker = new Worker(URL.createObjectURL(new Blob([src], {type: 'text/javascript'})));
worker.postMessage(editor.getValue());

const timer = setTimeout(() => {
  worker.terminate();
  JR.log('[警告] 执行超过 3 秒，已强制终止（可能存在死循环）');
}, 3000);

worker.onmessage = (e) => {
  if (e.data.type === 'done') clearTimeout(timer);
  ...
};
```

`terminate()` 立即生效，不像 `remove()` 要等当前任务跑完——这正是它能掐死死循环的原因。代价是 Worker 里没有 `document` / `window` / `alert` / `localStorage`。

#### 第二步：3 秒一刀切会误杀正常计算

实测一段 7000 万次的累加循环要跑 4 秒以上，第 3 秒就被终止，结果一个都没打印。**超时阈值定在哪儿都误杀**——因为「跑得久」和「跑不完」在外部看是一样的，停机问题不可判定。

于是改成**可选保护** + 两级阈值：

- 设置里加「死循环保护」开关，默认关闭
- **关闭**：不终止，也不改源码，执行超过 5 秒只在控制台提示一次「可能是死循环，请检查代码是否有误」
- **开启**：要给出「卡在哪一行」，光靠超时做不到——主线程拿不到 Worker 运行中的调用栈，Worker 卡住时也发不出心跳。只能用**源码插桩**

所以插桩只在**开启时**做。关闭状态的 5 秒提示指不出行号，这不是遗漏，是取舍：不改源码的好处是用户代码原样执行，也不会挡住正常的长计算。

#### 第三步：循环插桩定位行号

用 acorn 解析一遍源码，在每个 `while` / `for` / `do...while` / `for...of` / `for...in` 的循环体开头插一句：

```js
// 原文
while (i < 3) {
  i = i;
}

// 插桩后（插入内容不换行，所以行号不变）
while (i < 3) {if(!(++__jrN & 255))__jrCheck(2);
  i = i;
}
```

```js
// Worker 里的检查函数：每 256 轮迭代才被调用一次
var __jrMs = 1000, __jrTripped = false, __jrStat = {}, __jrGuardOn = false, __jrN = 0;
function __jrCheck(line) {
  if (__jrTripped) throw new Error("__JR_LOOP__" + line);
  var now = Date.now();
  var st = __jrStat[line];
  if (!st) { __jrStat[line] = { last: now, acc: 0 }; return; }
  st.acc += now - st.last;
  st.last = now;

  // 同一行累计超过 1 秒就抛出
  if (__jrGuardOn && st.acc >= __jrMs) { __jrTripped = true; throw new Error("__JR_LOOP__" + line); }
}
```

几个实现细节：

- **按行累计耗时，不按「连续」**：嵌套循环会让内外两层轮流调用检查函数，用「同一行连续执行」的话，外层计时会被内层不断重置，永远检测不到
- **每 256 轮才调一次**：每轮都调函数会让大循环明显变慢；插桩体里只留 `++__jrN & 255` 这种位运算，几乎没成本
- **第一次进入某行只记时间戳，不判定**：`__jrStat[line]` 首次出现时只记 `last`，第二次调用才开始累计，避免「刚进循环就误判」
- **单语句循环体要补花括号**：`for (;;) i++;` 得改成 `for (;;) { if(...)__jrCheck(2); i++; }`，`var` 的作用域不变
- **`__jrTripped` 粘滞标记**：用户代码自己写了 `try/catch` 包住循环时，第一次抛会被他吞掉，标记置位后每次检查都再抛，最终一定会逃出来
- **插桩失败要能降级**：代码本身有语法错误时 acorn 解析不出来，就按原样执行

#### 第四步：eval 太慢，必须换成 new Function

这一步是实测踩出来的：插桩和行号都正常，但 7000 万次的循环跑了一分钟还没结束。

原因是**在 Worker 里用 `eval` 执行用户代码**——`eval` 里的代码 V8 基本不做优化，同一段循环：

- `eval(code)`：十几秒，甚至更久
- `new Function(code)()`：几十毫秒（关保护 81ms，开保护带插桩 182ms）

所以执行改成 `(new Function(data.code))()`。注意 `new Function` 会在源码外加一层函数包装，错误栈里的 `<anonymous>:N` 比真实行号多 2，取行号时要减掉：

```js
var m = /<anonymous>:(\d+):(\d+)/.exec(err.stack);
var lineNo = m ? Number(m[1]) - 2 : 0;
```

插桩给出的死循环行号不受影响（那个是 `__JR_LOOP__行号` 直接抛出来的）。

#### 必须承认的边界

- 判定的是「某行循环累计执行超过 1 秒」，不是数学意义上的死循环；**正常但特别慢的循环也会被判定**，所以开关默认关闭，文案也写「可能是死循环」
- 递归导致的栈溢出不在循环范围内，由 `RangeError` 自己报出来
- 关闭保护时源码不改写，所以 5 秒提示**指不出行号**，只能提示「请检查代码是否有误」；要定位行号必须开保护
- 插桩会改写源码再执行，`Function.prototype.toString()` 之类反射能看到 `__jrCheck`，实际使用中几乎碰不到

验证：

1. 关保护 + `while (i < 3) { i = i; }`：约 5.5 秒后出现 `[提示] 执行已超过 5 秒，可能是死循环，请检查代码是否有误（可在设置里开启「死循环保护」定位到具体行）`，页面照常可用
2. 开保护 + 同一段代码：约 1 秒后出现 `第 2 行检测到死循环（该循环已连续执行超过 1 秒），已终止本次执行`
3. 开保护 + 三行代码 `foo.bar()`：报 `foo is not defined 行号:3`，行号既没被插桩挤歪，也没被 `new Function` 的包装偏移
4. 关保护 + 7000 万次累加：中途提示一次，但**最终打印出了结果**，耗时只有几十毫秒

### 本章 checkpoint

- 理解 `sandbox` 默认全禁、逐项放行；知道为什么不能加 `allow-same-origin`
- 会用 `srcdoc` + `postMessage` 做父子通信
- 知道重跑时 `remove()` 顺带清掉了上一轮所有副作用
- 知道 iframe 与页面同线程，死循环会锁死整页；能说清「Worker + terminate」为什么能解决
- 能解释「停机问题不可判定」为什么让超时阈值必然误杀，以及插桩为什么是拿到行号的唯一办法

---

## 第 3 章 · 接入 CodeMirror

**本章目标**：把 `textarea` 换成真正的编辑器——行号、高亮、自动括号。
**前置**：v2 已经能跑。
**产出**：v3。

### 3.1 为什么要换成 CodeMirror

`textarea` 的问题不在「不能输入」，而在所有编辑体验都要自己写：行号、语法高亮、自动补括号、Tab 缩进、光标定位……每一项都是独立工程。这类需求有成熟的库，选一个接进去就行。

本项目用 **CodeMirror 5**（不是 6）：它是「引入几个文件、`CodeMirror(容器, 配置)` 一下就能用」的形态，不需要构建工具，不需要打包，直接开浏览器就能跑。

### 3.2 四个必装文件

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/lib/codemirror.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/theme/monokai.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/theme/default.css">

<script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/lib/codemirror.js"></script>
<script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/javascript/javascript.js"></script>
```

四类文件缺一不可：

- `codemirror.css`：没有它编辑器连布局都是坏的
- `theme/*.css`：主题是纯 CSS，不加载就只是一个没颜色的框
- `mode/javascript/javascript.js`：语法高亮的规则表，不加载则整段代码同色
- `lib/codemirror.js`：本体

> 上面写的是 CDN 地址，因为你还是要先跑起来才谈得上优化。当前版本这些文件已经下载到 `lib/codemirror/` 并改成相对路径，原因和第 12 章的本地化一节讲的一致。`theme/default.css` 那一行在本地化时被删掉了——它在 CDN 上返回 404，默认主题的样式其实内联在 `codemirror.css` 里。

插件的加载方式一样，用到哪个加哪个：

```html
<script src=".../addon/edit/closebrackets.js"></script>   <!-- 自动补括号 -->
<script src=".../addon/hint/show-hint.js"></script>       <!-- 补全浮层 -->
<script src=".../addon/hint/javascript-hint.js"></script> <!-- JS 提示词库 -->
<script src=".../addon/comment/comment.js"></script>      <!-- Ctrl-/ 注释 -->
```

顺序要留意：插件脚本必须在 `lib/codemirror.js` **之后**，因为它依赖 `CodeMirror` 这个全局对象已经存在。

### 3.3 初始化

```js
const editor = CodeMirror(document.getElementById('cm-editor'), {
  value: savedCode ?? defaultCode,
  mode: "javascript",
  theme: savedTheme ?? "monokai",
  lineWrapping: true,
  lineNumbers: true,
  tabSize: 2,
  indentWithTabs: false,
  autoCloseBrackets: true,
  hintOptions: { completeSingle: false }
});
```

几个参数值得单独说：

- `mode: "javascript"`：对应你加载的 mode 文件。写成 `"js"` 也能识别，但和文件对应关系最容易记的是全名
- `lineWrapping: true`：长行折行。不开的话用户要横向滚动才能看到一行末尾
- `tabSize: 2` 配 `indentWithTabs: false`：按 Tab 插入两个空格而不是制表符。这样复制出去的代码在任何地方缩进都一致
- `autoCloseBrackets: true`：敲 `(` 自动补 `)`。需要 `closebrackets.js` 已加载
- `completeSingle: false`：补全只有一个候选时**不要**自动补上。这个设置很关键，否则用户打一个 `f` 就被自动改成 `function`，反而打断输入

### 3.4 自定义按键

`extraKeys` 用来接管按键：

```js
extraKeys: {
  "Ctrl-Space": "autocomplete",
  "Ctrl-/": "toggleComment",
  "Cmd-/": "toggleComment",
  "Tab": function(cm) {
    if (cm.somethingSelected()) cm.indentSelection("add");
    else cm.replaceSelection("  ", "end");
  },
  "Shift-Tab": function(cm) { cm.indentSelection("subtract"); }
}
```

- 值是字符串（`"autocomplete"`、`"toggleComment"`）时表示调用 CodeMirror 内置命令
- `Ctrl-/` 与 `Cmd-/` 写两条：macOS 上用户按 Cmd，Windows/Linux 按 Ctrl
- `Tab` 单独接管，是为了实现「有选区时整体缩进、没选区时插入两个空格」——不接管的话 Tab 会把焦点移出编辑器
- `autoCloseBrackets` 打开后，再输入闭合符号会被「跳过」而不是重复插入，这是插件的默认行为，不用额外处理

### 3.5 那个必须记住的坑：`refresh()`

CodeMirror 的渲染依赖它对字符宽度、行高的测量。只要**容器尺寸或字体**变了，它的测量就过期了，表现为：

- 光标位置和文字对不上
- 滚动条长度不对
- 折行位置错乱

解法就是调一次 `editor.refresh()`，让它重新测。项目里在字号设置处调它：

```js
function applyFontSizes() {
  document.documentElement.style.setProperty("--editor-font-size", editorFontSize + "px");
  ...
  editor.refresh();   // 字号变了，重新测量
}
```

什么时候必须调：改字号、弹窗打开导致容器尺寸变化、窗口 resize（CodeMirror 5 对 resize 有内置处理，但嵌套容器里不一定准）。

### 验证

1. 打开页面，编辑器有行号和语法高亮
2. 敲 `(` 自动出现 `)`；敲 `)` 时被跳过
3. 选中两行按 Tab，整体右移两格；按 Shift-Tab 退回
4. 选中一行按 `Ctrl-/`，行首出现 `//`，再按一次消失
5. 写一行超长代码，开启折行后不出现横向滚动条

### 本章 checkpoint

- 知道 CodeMirror 5 要哪几类文件、加载顺序有什么要求
- 能解释 `completeSingle: false` 为什么要关掉
- 记住「改尺寸/字号后要 `refresh()`」这一条

---

## 第 4 章 · 输出面板：把一堆值变成可读的文本

**本章目标**：让控制台输出的东西看起来像浏览器自己的 console。
**前置**：v3，已经有 `postMessage` 通路，但输出是 `[object Object]` 和 `3,4`。
**产出**：v4。

### 4.1 问题出在哪

最初一行代码是这样写的：

```js
console.log = function(...args) {
  window.parent.postMessage({ type: 'log', data: args.join(' ') }, '*');
  oldLog.apply(console, args);
};
```

`args.join(' ')` 会把每个参数转成字符串再拼起来。而 `String([3, 4])` 的结果是 `"3,4"`：

```js
[3, 4].join(' ')   // "3,4"  ← 数组的 toString 用逗号连接，没有空格
String([3, 4])     // "3,4"
String({ a: 1 })   // "[object Object]"
```

所以 `console.log([3, 4])` 打出来是 `3,4`，`console.log({a:1})` 打出来是 `[object Object]`。浏览器自己的 console 不是这么干的——它按类型分别渲染，数组显示成 `[3, 4]`。

### 4.2 按类型分派

核心是一个格式化函数，按值的类型决定怎么转成文本：

```js
function fmt(v, depth, seen) {
  depth = depth || 0;
  seen = seen || new Set();

  if (v === null) return "null";
  if (v === undefined) return "undefined";

  const t = typeof v;
  if (t === "string") return depth ? JSON.stringify(v) : v;   // 顶层字符串不加引号
  if (t === "number" || t === "boolean" || t === "bigint") return String(v);
  if (t === "symbol") return v.toString();
  if (t === "function") return "[Function: " + (v.name || "anonymous") + "]";
  if (t !== "object") return String(v);

  if (seen.has(v)) return "[Circular]";
  if (depth >= 4) return Array.isArray(v) ? "[Array]" : "[Object]";

  try {
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      seen.add(v);
      const out = "[" + v.map(item => fmt(item, depth + 1, seen)).join(", ") + "]";
      seen.delete(v);
      return out;
    }
    if (v instanceof Date) return v.toString();
    if (v instanceof Error) return v.name + ": " + v.message;

    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return String(v);
    ...
  } catch (e) {
    return String(v);
  }
}
```

几个设计决定，每个都能讲出理由：

**顶层字符串不加引号，嵌套的加。** `console.log("hi")` 应该输出 `hi`，但 `console.log(["a", "b"])` 里的元素显示 `["a", "b"]` 更清楚——否则看不出哪些是字符串。

**数组用 `", "` 连接。** 这就是为了修掉 `3,4` 那个问题：`[3, 4]` 而不是 `[3,4]`。

**只展开「普通对象」。** `Object.getPrototypeOf(v) === Object.prototype` 才继续往下展开。`Map`、`Set`、类实例的 proto 不是它，就退回 `String(v)` = `[object Map]`。这一点是刻意的：把 `Map` 强行展开成 `{}` 比原来还差。

**循环引用与深度上限。** `const a = {}; a.self = a;` 这种结构会让递归无限进行，`seen` 这个 Set 负责在第二次遇到同一个对象时返回 `[Circular]`。深度上限 4 是为了防止 `document` 这类巨大对象把控制台刷爆。

**`try/catch` 兜底。** 自定义对象的 getter 可能抛错，展开时抛错就退回 `String(v)`，不让格式化把整个输出搞崩。

### 4.3 接到 console 上

```js
console.log = function(...args) {
  const parts = [];
  for (let i = 0; i < args.length; i++) parts.push(fmt(args[i], 0, null));
  window.parent.postMessage({ type: 'log', data: parts.join(' ') }, '*');
  oldLog.apply(console, args);
};
```

每个参数独立格式化，再用空格拼接。这样 `console.log("hi", 1.5, true)` 得到 `hi 1.5 true`，和浏览器 console 的观感一致。

### 4.4 父页面那侧

```js
function appendLog(text) {
  consoleBox.textContent += text + '\n';
  consoleBox.scrollTop = consoleBox.scrollHeight;   // 滚到底
}
```

用 `textContent` 而不是 `innerHTML`：用户代码里可能打出 HTML 字符串，用 `innerHTML` 会被浏览器解析成真实节点（轻则显示错乱，重则 XSS）。`textContent` 始终按纯文本处理。

`scrollTop = scrollHeight` 是「追加一行就滚到底」的标准写法。

### 验证

```js
console.log([3, 4]);                       // 期望 [3, 4]
console.log("hi", 1.5, true, null, undefined);  // hi 1.5 true null undefined
console.log({a: 1, b: [2, 3]});            // {a: 1, b: [2, 3]}
console.log([1, ["x", "y"], {k: "v"}]);    // [1, ["x", "y"], {k: "v"}]
console.log([]);                            // []
function greet() {}
console.log(greet, new Date(2026, 0, 1));  // [Function: greet] Thu Jan 01 2026 ...
console.log(new Map([[1, 2]]));            // [object Map]
const c = {}; c.self = c; console.log(c);  // {self: [Circular]}
```

### 本章 checkpoint

- 知道 `String()` 与 `JSON.stringify()` 在数组、对象上的差别
- 理解为什么顶层字符串不加引号
- 知道为什么用 `textContent` 而不是 `innerHTML`
- 记住「Map/类实例不展开」是刻意的取舍，不是 bug

---

## 第 5 章 · 持久化与首次进入

**本章目标**：刷新不丢代码，第一次进来有个友好的开场。
**前置**：v4。
**产出**：v5。

### 5.1 存哪儿：localStorage

```js
const STORAGE_KEY = "js_runner_code";
const THEME_KEY = "js_runner_theme";

const savedCode = localStorage.getItem(STORAGE_KEY);
const savedTheme = localStorage.getItem(THEME_KEY);
```

`localStorage` 的三个特点决定了它适合这个场景：容量 5MB 左右够用、同步读写不用等、同源自动共享。

三种值要分清：

- `null`：从来没存过
- `""`：存过，但内容被清空了
- `"..."`：正常内容

`getItem` 返回 `null` 和 `""` 是两种完全不同的状态，后面「首次进入」的判断就靠这个差别。

### 5.2 什么时候写

```js
editor.on('change', () => {
  localStorage.setItem(STORAGE_KEY, editor.getValue());
  ...
});
```

每次内容变化都写。`localStorage` 同步写入会阻塞主线程，代码长的时候理论上该做防抖，但本地小文件（几百行）写入耗时在毫秒级，直接写反而省掉「什么时候存」的复杂度。真要注意性能，用 300ms 防抖即可。

### 5.3 默认内容与回填

```js
const defaultCode = `console.log("编辑器默认自动运行代码，可以在设置页面进行修改~");
`;

const editor = CodeMirror(..., {
  value: savedCode ?? defaultCode,     // 存过就用存的，没存过用默认
  ...
});
```

`??` 只在左值为 `null`/`undefined` 时取右边。这里不能用 `||`：如果用户把代码清空了，`savedCode` 是 `""`，用 `||` 会又变回默认代码，用户的清空操作就白做了。

### 5.4 第一次进来的光标位置

需求是：首次进入时光标停在第 2 行（默认那行代码的换行之后），并且编辑器要有焦点，用户可以立刻打字。

```js
const isFirstVisit = savedCode === null;

if (isFirstVisit) {
  editor.setCursor({ line: 1, ch: 0 });   // 行号从 0 开始，第 2 行就是 1
}
```

`setCursor` 的行列都从 0 起算，这是最容易写错的地方。

### 5.5 聚焦时要考虑后台标签

```js
if (isFirstVisit || savedCode === "") {
  const focusEditor = () => {
    editor.focus();
    if (isFirstVisit) editor.setCursor({ line: 1, ch: 0 });
  };
  if (document.hasFocus()) {
    focusEditor();
  } else {
    window.addEventListener("focus", focusEditor, { once: true });
  }
}
```

现象：页面在后台标签里打开（比如从别的页面点了个链接过来），马上调 `editor.focus()` 是无效的——浏览器不允许后台窗口抢焦点。用户切回来以后，光标就还是不在。

解法：先判断 `document.hasFocus()`，没焦点就挂一个一次性的 `focus` 监听，等用户第一次切到这个标签时再聚焦。

`{ once: true }` 保证这个监听执行一次就自行移除，不会每切一次都重设光标。

### 验证

1. 首次打开：编辑器里是那行提示文案，光标在第 2 行，直接打字能输入
2. 改成 `let a = 1`，刷新：内容还在
3. 把代码全删（内容变 `""`），刷新：为空，不是默认文案
4. 在另一个页面点链接跳到本页（后台加载），切回来时编辑器有焦点

### 本章 checkpoint

- 分清 `null` 和 `""` 在存储里的含义，以及为什么用 `??` 不用 `||`
- 知道 `setCursor` 从 0 起算
- 记住后台标签会忽略 `focus()`，需要 `focus` 事件兜底

---

## 第 6 章 · 界面结构：工具栏与两个弹窗

**本章目标**：功能长起来以后，按钮不能全堆在工具栏上。
**前置**：v5，已经有运行、清空、格式化、设置这些能力。
**产出**：v6。

### 6.1 信息分层

工具栏只放**高频、一眼就懂**的操作：

```html
<div class="btn-group">
  <button id="runBtn">运行</button>
  <button id="clearEditor">清空</button>
  <button id="formatCode">格式化</button>
  <button id="settingsBtn">设置</button>
</div>
```

低频的、带状态的、带选项的，收进「设置」里：字号、自动运行、主题、导入/导出。判断标准很朴素——**每天要用十次的和一个月改一次的，不该在同一层**。

### 6.2 弹窗的三层结构

```html
<div class="modal-mask" id="settingsMask">      <!-- 半透明遮罩，铺满全屏 -->
  <div class="settings-modal">                    <!-- 面板 -->
    <div class="settings-header">…</div>          <!-- 标题 + ✕ -->
    <div class="settings-body">…</div>            <!-- 内容区 -->
  </div>
</div>
```

显隐靠 class 切换，不直接改 `display`：

```css
.modal-mask { display: none; }
.modal-mask.show { display: flex; }
```

```js
function openSettings() { settingsMask.classList.add("show"); }
function closeSettings() { settingsMask.classList.remove("show"); }
```

好处是所有样式集中在 CSS 里，JS 只管状态；以后想加淡入动画，改 CSS 就行，不用动逻辑。

### 6.3 三种关闭方式

一个合格的弹窗，用户至少有三种直觉出口：

```js
closeSettingsBtn.onclick = closeSettings;          // 1. ✕
settingsMask.onclick = (e) => {                    // 2. 点遮罩
  if (e.target === settingsMask) closeSettings();
};
document.addEventListener("keydown", (e) => {      // 3. Esc
  if (e.key === "Escape" && settingsMask.classList.contains("show")) {
    closeSettings();
  }
});
```

第 2 条那个 `if (e.target === settingsMask)` 是重点。点击事件会冒泡：点面板内部，`e.target` 是面板里的某个元素，但事件也会经过遮罩。只有 `e.target` 恰好等于遮罩本身，才说明用户点的是「面板外面的空白处」，这时才该关。

Esc 的判断里带上 `classList.contains("show")`，避免面板没打开时也响应。

### 6.4 危险操作要二次确认

「清空」会同时清掉编辑器和控制台，且不可撤销。所以它不是直接执行，而是先弹确认框：

```js
clearEditorBtn.onclick = () => { openConfirm(); }

function openConfirm() {
  confirmMask.classList.add("show");
  confirmCancelBtn.focus();     // 默认聚焦「取消」
}
```

**默认焦点给「取消」**，理由很直接：用户下意识按回车时，应该是不执行。如果默认焦点在「确定清空」上，一次误按就把代码删了。

关闭后把焦点还给工具按钮：

```js
function closeConfirm() {
  confirmMask.classList.remove("show");
  clearEditorBtn.focus();
}
```

这是键盘可用性的常规做法：弹窗关掉后，焦点应该回到打开它的那个控件，而不是飘到页面起点。

### 6.5 布局用 flex，不靠宽度猜

```css
.header-bar { display: flex; align-items: center; justify-content: space-between; }
.btn-group  { display: flex; gap: 8px; }
```

标题在左、按钮在右，中间用 `space-between` 自动分开，按钮之间用 `gap` 而不是 `margin`——`gap` 不会在首尾多出空白，也不用处理「最后一个按钮不要右外边距」这种特例。

### 验证

1. 点「设置」弹出面板，四种方式都能关（✕、点遮罩、Esc、点面板内部不会关）
2. 点「清空」先弹确认框，焦点在「取消」上，直接回车不会清空
3. 点确认框的遮罩或 Esc，编辑器内容保持不变
4. 窗口拉宽拉窄，标题和按钮始终在两端，不重叠

### 本章 checkpoint

- 知道用 class 切显隐，而不是在 JS 里改 `display`
- 知道点遮罩关闭为什么要判断 `e.target === mask`
- 记住危险操作默认焦点给「取消」

---

## 第 7 章 · 字号与主题：两套不同的机制

**本章目标**：字号可调、主题可切，且都能记住。
**前置**：v6 的设置面板。
**产出**：v7。

### 7.1 字号为什么要走 CSS 变量

字号影响的地方不止编辑器：控制台、行号栏都跟着变。如果每个元素各写一个 `font-size`，改一次要动多处，还容易漏。

```css
:root {
  --editor-font-size: 25px;
  --console-font-size: 14px;
}
#cm-editor { font-size: var(--editor-font-size); }
#console   { font-size: var(--console-font-size); }
```

JS 只改一处：

```js
function applyFontSizes() {
  document.documentElement.style.setProperty("--editor-font-size", editorFontSize + "px");
  document.documentElement.style.setProperty("--console-font-size", consoleFontSize + "px");
  // 正在输入的时候别去改框里的值，不然打字会被打断
  if (document.activeElement !== editorFontValueEl) editorFontValueEl.value = String(editorFontSize);
  if (document.activeElement !== consoleFontValueEl) consoleFontValueEl.value = String(consoleFontSize);
  editor.refresh();    // 字号变了，CodeMirror 必须重新测量
}
```

`document.documentElement` 就是 `:root` 本身，`setProperty` 写入的值会立刻作用到所有引用这个变量的地方。

### 7.2 范围校验放在读和写两处

```js
const FONT_RANGE = {
  editor:  { min: 12, max: 48, def: 25 },
  console: { min: 10, max: 28, def: 14 }
};

function readFont(key, conf) {
  const raw = parseInt(localStorage.getItem(key), 10);
  if (Number.isNaN(raw)) return conf.def;
  return Math.min(conf.max, Math.max(conf.min, raw));   // 读的时候夹一次
}
```

读的时候夹一次很重要：用户可能在 DevTools 里把 `localStorage` 改成 `9999`，或者旧版本存过超出范围的值。夹住能保证界面永远不会因为这个崩掉。

写的时候也夹：

```js
function stepFont(target, delta) {
  const conf = FONT_RANGE[target];
  const current = target === "editor" ? editorFontSize : consoleFontSize;
  const next = Math.min(conf.max, Math.max(conf.min, current + delta));
  if (next === current) return;        // 到边界直接返回，不写存储
  ...
}
```

`if (next === current) return` 避免在边界上反复往 `localStorage` 写无意义的值，也避免按钮看起来没反应却一直在触发存储写入。

### 7.3 数字框：只在提交时生效

字号除了 `−` / `+`，还能直接点数字框打字（字号从 12 跳到 48，点 36 下按钮确实没必要）。但「边打字边生效」是个坑：输 `4` 的那一瞬间字号就变成 4 被夹成 12，整篇代码重排一次；再输 `8`，又重排一次。所以输入过程中一个字都不应用，等提交：

```js
const commit = () => {
  const raw = parseInt(el.value.replace(/[^\d]/g, ""), 10);
  if (Number.isNaN(raw)) { el.value = String(currentFont(target)); return; }
  el.value = String(setFont(target, raw));   // setFont 里夹范围、落盘、applyFontSizes
};

el.addEventListener("focus", () => el.select());        // 点进来就是全选，直接覆盖
el.addEventListener("input", () => {                    // 只清理非法字符，不动字号
  const cleaned = el.value.replace(/[^\d]/g, "");
  if (cleaned !== el.value) el.value = cleaned;
});
el.addEventListener("blur", commit);                    // 点别处 = 提交
el.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); commit(); el.blur(); }
  else if (e.key === "Escape") { el.value = String(currentFont(target)); el.blur(); }
});
```

`commit` 里有一个细节值得记：**先把夹好的值写回输入框，再返回**。用户输 `60`，框里该显示 `48` 而不是继续放着 `60`——不然界面上写着一个不生效的数字，下次看到会以为坏了。

还有个必然会踩到的收尾问题：输完没提交就按 Esc 关掉设置面板，输入框里的 `60` 留在 DOM 里，而真正生效的还是 25。面板再打开时框里显示的是这个残留值。修法不是「关闭时清一次」，而是**打开时对齐**——面板每次打开都把框里的值同步成当前生效的字号（`JR.syncFontInputs`），这样无论上次怎么退出，看到的都是真的。

### 7.4 滚轮调字号：只在聚焦时接管

输入框聚焦之后，滚动滚轮应该调字号而不是滚面板。两个要点：

```js
el.parentNode.addEventListener("wheel", (e) => {
  if (document.activeElement !== el) return;   // 没聚焦就不管，让页面正常滚
  e.preventDefault();                          // 聚焦了就吃掉默认滚动
  wheelAcc += e.deltaY;
  const steps = Math.trunc(wheelAcc / 100);    // 攒够一格才动
  if (!steps) return;
  wheelAcc -= steps * 100;
  setFont(target, currentFont(target) - steps); // 向上滚 deltaY 为负 → 字号变大
  el.value = String(currentFont(target));       // 框里同步，焦点在自己身上 applyFontSizes 不会写
}, { passive: false });
```

- **为什么监听在 `parentNode` 上**：输入框只占方框左边一小块，鼠标大概率领在右边的 `px` 上。事件冒泡到外层那个 `<label>` 才收得全。
- **为什么要攒够一格**：鼠标一格 `deltaY` 是 100，触控板一次能发十几个 20、30 出来。按事件数走，鼠标滚一格跳 1px、触控板摸一下就跳 5px，手感完全不一样。攒到 100 再动，两边都是「一格 1px」。
- **为什么 `passive: false`**：只有显式声明非 passive 才能 `preventDefault()`，否则浏览器直接忽略。
- **为什么聚焦时要自己写 `el.value`**：`applyFontSizes()` 有个「正在输入就别动框里的值」的保护（7.3），滚轮走的是同一套函数，所以得手动同步这一次。
- 滚轮连滚会连着叫 `JR.updateTail()`，而末尾留白那套校正要 `refresh()` 好几次，所以 `updateTail` 里用一帧合并，只算最后一次。

### 7.5 主题：两套机制要同步

这里有个容易搞混的点：**CodeMirror 的主题和页面的主题不是一回事**。

- 编辑器的配色由 `editor.setOption("theme", "monokai" | "default")` 控制，靠换 CSS 类，改的是 `.cm-s-monokai` 这类选择器下的颜色
- 页面其余部分（背景、按钮、控制台）由 `body.light-mode` 这个 class 控制，靠我们自己写的 CSS

所以切主题要**同时做两件事**：

```js
themeBtn.onclick = () => {
  isDark = !isDark;
  if (isDark) {
    editor.setOption("theme", "monokai");
    document.body.classList.remove("light-mode");
    localStorage.setItem(THEME_KEY, "monokai");
  } else {
    editor.setOption("theme", "default");
    document.body.classList.add("light-mode");
    localStorage.setItem(THEME_KEY, "default");
  }
  updateThemeBtn();
}
```

只改其中一个，就会出现「编辑器是浅色、控制台还是黑的」这种割裂。

**按钮本身没跟着 `body.light-mode` 换图标**：主题按钮里塞了两枚 SVG（太阳、月亮），显示哪一枚由 CSS 决定——`body.light-mode` 时藏太阳、露月亮：

```css
.tool-btn .theme-icon-moon { display: none; }
body.light-mode .tool-btn .theme-icon-sun { display: none; }
body.light-mode .tool-btn .theme-icon-moon { display: block; }
```

选选择器的时候踩了一下：一开始写的是 `.theme-icon-moon { display: none }`，结果两枚图标同时显示、叠成一团。原因是 `.tool-btn svg { display: block }`（0,1,1）比 `.theme-icon-moon`（0,1,0）优先级高，后来那条把它盖回去了。补上 `.tool-btn` 前缀，两边同级，靠顺序生效。

用 CSS 而不是 JS 换图标，好处是**不用两处同步**：主题状态只有一个来源（`body` 的 class），图标只是它的投影。JS 只负责悬浮提示的文案（「切换到浅色 / 暗黑」），因为那是文字，CSS 表达不了。

主题放在工具栏而不是设置面板里，是后来的调整：它是高频、即时、纯视觉的开关，翻进设置里点两次不如在顶栏点一次；顺带设置面板少一行，命名也不用再纠结「编辑器主题」还是「整站主题」。

### 7.6 自动运行开关

一个 `.switch` 样式的开关，比原生 checkbox 好看：

```html
<label class="switch">
  <input type="checkbox" id="autoRunToggle" checked>
  <span class="switch-slider"></span>
</label>
```

真正的 `input` 用 `opacity: 0` 藏起来，`span` 负责画滑块，点击 `label` 时原生 `input` 会被切换——所以 `input` 的 `change` 事件照常触发，逻辑不用自己造。

```js
let autoRun = localStorage.getItem(AUTORUN_KEY) !== "off";
autoRunToggle.checked = autoRun;

autoRunToggle.onchange = () => {
  autoRun = autoRunToggle.checked;
  localStorage.setItem(AUTORUN_KEY, autoRun ? "on" : "off");
  if (!autoRun) clearTimeout(runTimer);   // 关掉时把待执行的定时器清掉
};
```

判断写成 `!== "off"` 而不是 `=== "on"`：这样「从未设置过」和「设置为 on」都是开，默认就是开着，符合直觉。

### 验证

1. 编辑器字号调到 40px，编辑器行号、代码整体变大，光标位置仍然对得上（`refresh()` 生效）
2. 刷新页面，字号还是 40px
3. 一直点「−」到 12px，按钮不再变小，也不会再写存储
4. 点顶栏的主题按钮：编辑器、页面背景、控制台、按钮全部一起变浅，图标从太阳换成月亮；再点一次全部变回深色
5. 关掉自动运行，改代码不再自动执行；点「运行」仍能手动跑
6. 点字号框，框里数字自动全选；输 `34` 回车，编辑器立刻变成 34px，框里显示 `34`
7. 输 `60` 回车，框里变成 `48`（夹到上限），字号也跟着是 48
8. 输 `12` 不回车直接按 Esc，框里回到当前生效的字号，字号不变
9. 输完没提交就关掉设置面板，再打开，框里显示的是真正生效的字号，不是刚才残留的数字
10. 点进字号框后滚鼠标滚轮：向上滚字号变大、向下变小，一格 1px，设置面板本身不跟着滚
11. 不聚焦、光标只是停在框上面时滚轮：字号不动，页面照常滚
12. 一直滚到 48 / 12，到边界就停住，不会越滚越小或越滚越大

### 本章 checkpoint

- 理解 CSS 变量在这类「一处改、多处生效」场景的价值
- 记住范围校验要在读和写两处都做
- 记住输入框别边打字边生效，也别让框里留着一个不生效的数字
- 知道滚轮接管要「先判聚焦、再 preventDefault、并且 passive: false」，还要把触控板的细碎 delta 攒够一格
- 记住 CodeMirror 主题与页面主题是两套，必须同步

---

## 第 8 章 · 补全第一级：先把现成的用起来

**本章目标**：打字时能弹出候选，而且知道什么时候该弹、什么时候不该弹。
**前置**：v7。
**产出**：v8。

### 8.1 CodeMirror 的补全体系长什么样

三个角色：

- `show-hint.js`：负责浮层本身——弹出、定位、上下键选择、回车确认
- `javascript-hint.js`：负责提供候选词表（全局对象、关键字、少量局部作用域）
- `registerHelper("hint", "javascript", fn)`：把「候选来源」换成你自己的函数

默认用起来只要两步：

```js
// 1. 快捷键触发
extraKeys: { "Ctrl-Space": "autocomplete" }

// 2. （可选）自动触发
editor.on("inputRead", (cm) => cm.showHint());
```

第一步就有了：按 `Ctrl-Space` 弹候选。但用户期望的是「打字就弹」，于是 `inputRead` 上阵。

### 8.2 无条件的 inputRead 会变成噪音

```js
editor.on("inputRead", (cm) => cm.showHint());   // 最初就是这么写的
```

问题马上来了：敲 `;` 弹、敲 `:` 弹、敲 `,` 弹、敲 `.` 弹、敲中文标点也弹、写数字 `29` 也弹。用户每敲一个非字母字符都要看到一个浮层闪一下，很快就烦。

根因是 `inputRead` 只说明「有字符被输入」，不区分是什么字符。所以要在里面自己判断。

### 8.3 定义触发字符

```js
// 只在输入标识符字符（字母、下划线、$、汉字）时弹出补全
const HINT_TRIGGER = /^[A-Za-z_$\u4e00-\u9fff]$/;

editor.on('inputRead', function(cm, change) {
  if (cm.state.completeActive) return;      // 浮层已经开着，不要重入
  const typed = change.text.join("");
  if (!HINT_TRIGGER.test(typed)) return;
  cm.showHint();
});
```

三个细节：

**`\u4e00-\u9fff` 是中日韩统一表意文字区。** 中文变量名（`let 用户`）也该触发，否则中文标识符完全没有补全。

**`cm.state.completeActive` 判断。** 浮层已经显示时再调 `showHint`，会重建列表、丢掉当前的选中位置。跳过它。

**为什么第一次版本里这个正则还带了 `0-9`。** 最初的写法是 `/[A-Za-z0-9_$]/`，觉得「数字也是标识符的一部分」。这个判断错在两处：数字不能作为标识符的开头；而且在对象字面量里写值时（`age: 29`），敲 `2` 会弹出一整屏无关候选，纯属干扰。把数字移出去之后，写数值不再被打断。

### 8.4 但「标识符 + 点」要弹

只留字母之后，`obj.` 这种成员访问反而不弹了——`.` 不在触发集合里。这是个真实的取舍：`.` 既是「成员访问」，也是「数字小数点」。

```js
// 例外：标识符后输入 "." 时要弹出成员提示
const MEMBER_DOT = /[A-Za-z_$][\w$]*\.$/;

editor.on('inputRead', function(cm, change) {
  ...
  if (typed === ".") {
    const cur = cm.getCursor();
    const before = cm.getLine(cur.line).slice(0, cur.ch);
    if (MEMBER_DOT.test(before)) cm.showHint();
    return;                                  // 点号不做普通触发
  }
  ...
});
```

`MEMBER_DOT` 要求句点是**紧跟在标识符后面**的：`obj.` 命中，`1.`（数字小数点）不命中。这就是用正则区分两种含义的办法——看前一个字符是什么。

### 8.5 名字敲全了就不该再提示

现象：`const person` 打到 `pers` 时，候选里出现了 `person` 自己。用户正在声明它，把它当候选提示毫无意义。

修正只有一行：

```js
data.names.forEach((name) => {
  // 名字已经完整敲出来（与当前前缀完全一致）就不再作为候选
  if (name === prefix || existing.has(name)) return;
  ...
});
```

`prefix` 是当前光标前的那个标识符片段（用 `/[A-Za-z_$][\w$]*$/` 从光标所在行截出来的）。

这里有过一次反复：一开始把这行删了，理由是「语法树里拿到的就是已声明的名字，应该都提示」，结果用户立刻截图指出来——声明到一半时提示自己正在声明的名字，是明显的干扰。加回来才算对。

### 8.6 结果如何合并

光有触发规则还不够，还要把「默认候选」和「我们自己收集的候选」合到一起：

```js
CodeMirror.registerHelper("hint", "javascript", function(cm, options) {
  const base = (baseJsHint && baseJsHint(cm, options)) || { list: [], from: cm.getCursor() };
  const baseList = base.list || [];
  const existing = new Set(baseList.map(it => typeof it === "string" ? it : it.text));
  const list = baseList.slice();
  ...
  if (list.length === baseList.length) return base;   // 没新增任何东西，交回默认结果
  return { list, from: ..., to: ... };
});
```

要点：

- 先保存原生函数 `const baseJsHint = CodeMirror.hint.javascript;`，再注册自己的，否则会覆盖后拿不到原实现
- 用 `Set` 去重，默认候选里已有的名字不再重复加
- 如果一个都没新增，直接把 `base` 返回——避免我们自己构造的 `from/to` 干扰默认行为

### 8.7 注释和字符串里不该补全

```js
const tokenType = cm.getTokenAt(cur).type || "";
if (/comment|string/.test(tokenType)) return base;
```

`getTokenAt` 能拿到光标所在 token 的类型（`comment`、`string`、`variable-2` 等）。在注释或字符串里，用户输入的是自然语言或文本内容，弹代码候选是错的。

### 验证

1. 敲字母 `f`：弹候选，包含 `function`、`false` 等
2. 敲 `;` `:` `,` `.`（在数字后）`（`：都不弹
3. 写 `const obj = {a: 1};` 换行写 `obj.`：弹成员列表（此时可能为空，下一章补数据）
4. 写 `const person`，继续敲 `pers`：候选里不再有 `person`
5. 在 `//` 注释里敲字母：不弹

### 本章 checkpoint

- 知道 `inputRead` 是「任何输入」都会触发，必须自己过滤字符
- 知道数字为什么不能放在触发集合里
- 理解 `.` 的两种含义怎么用正则区分
- 记住「名字等于前缀就跳过」这条排除规则

---

## 第 9 章 · 补全第二级：认识你自己写的名字

**本章目标**：让补全包含当前文件里自己声明的变量、函数、参数。
**前置**：v8。
**产出**：v9。

### 9.1 第一版：正则扫描

```js
function collectNamesWithRegex(code) {
  const names = new Set();
  const takeDeclarators = (raw) => {
    String(raw).split(",").forEach((piece) => {
      const left = piece.split("=")[0];
      const ids = left.match(/[A-Za-z_$][\w$]*/g) || [];
      ids.forEach((id) => names.add(id));
    });
  };

  let m;
  const declRe = /\b(?:const|let|var)\s+([^;\n]+)/g;   // const/let/var 声明
  while ((m = declRe.exec(code)) !== null) takeDeclarators(m[1]);

  // function / class 名、参数列表……
  return names;
}
```

正则方案覆盖了最常见的情况：`const a = 1, b = 2;`、`const { x, y } = obj;`、`function foo(bar)`、箭头函数参数。

### 9.2 正则的天花板

试几段代码就会发现它的边界：

```js
// 1. 注释里的「声明」会被收进来
// const fake = 1;

// 2. 字符串里的也会
const s = "const notReal = 2";

// 3. 解构参数
function f({ x, y }) {}      // 正则只能拿到 x、y 的一部分情况

// 4. catch 参数被漏掉
try {} catch (e) {}          // e 拿不到

// 5. 嵌套与多行
const a = {
  b: 1
};
```

正则本身没有「语法结构」的概念，它只认字符模式，所以这些情况要么误收、要么漏收。要 100% 准确，需要一个真正的解析器。

### 9.3 引入 acorn

选择是 **acorn + acorn-loose**：

- `acorn`：标准 JS 解析器，遇到语法错误直接抛异常
- `acorn-loose`：基于 acorn 的容错版本，**代码不完整也能解析**，把看不懂的地方当空语句跳过

这一点至关重要。用户是在**写代码的过程中**请求补全的，此刻的文本十有八九是残缺的（`const person` 还没写完赋值），严格解析必然抛错，容错解析才能继续工作。

```js
const ast = window.acorn.loose.parse(code, { ecmaVersion: "latest" });
```

两个 UMD 包都是往 `window.acorn` 上挂东西，加载顺序：先 `acorn.js`，再 `acorn-loose.js`（后者依赖前者）。本项目为了不拖慢首屏，这两个脚本用 `defer` 放在 `head` 里。

### 9.4 遍历：用显式栈代替递归

```js
const stack = [ast];
while (stack.length) {
  const node = stack.pop();
  if (!node || typeof node.type !== "string") continue;

  switch (node.type) {
    case "VariableDeclarator": ...
    case "FunctionDeclaration": ...
    case "ClassDeclaration": ...
  }

  for (const key in node) {
    if (key === "type" || key === "start" || key === "end" || key === "loc" || key === "range") continue;
    const val = node[key];
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        const child = val[i];
        if (child && typeof child.type === "string") stack.push(child);
      }
    } else if (val && typeof val === "object" && typeof val.type === "string") {
      stack.push(val);
    }
  }
}
```

为什么不用「遍历到 `VariableDeclarator` 就递归子节点」的写法：深层嵌套的代码（大括号套大括号）会把调用栈压深，极端情况爆栈。显式栈把递归换成循环，深度由内存而不是调用栈决定。

`for (const key in node)` 这一圈是「通用子节点遍历」：AST 节点的子节点可能放在 `body`、`declarations`、`init`、`params` 等各种字段里，逐个判断太琐碎。跳过 `start`/`end`/`loc`/`range` 是为了绕开位置信息对象（它们不是节点）。

### 9.5 收集哪些结构

| 节点类型 | 收集什么 |
| --- | --- |
| `VariableDeclarator` | 声明的名字（含解构模式） |
| `FunctionDeclaration` / `FunctionExpression` / `ArrowFunctionExpression` | 函数名 + 所有参数 |
| `ClassDeclaration` / `ClassExpression` | 类名 |
| `CatchClause` | `catch (e)` 里的 e |
| `ImportDeclaration` | import 进来的本地名 |

`addPatternIds` 负责把一个「模式」拆成名字：`Identifier` 直接取名字，`ObjectPattern` / `ArrayPattern` 递归到里面的 `Property` / `RestElement`。

### 9.6 缓存：别每次都重新解析

补全在每次按键时都可能触发，每敲一个字母就完整解析一遍全文，几百行代码时会有明显的卡顿。

```js
const userDataCache = { gen: -1, astReady: false, names: new Set(), members: null };

function getUserData(cm) {
  const gen = cm.changeGeneration();
  const astReady = !!(window.acorn && window.acorn.loose);
  if (userDataCache.gen === gen && userDataCache.astReady === astReady) {
    return userDataCache;              // 内容没变，直接用上次结果
  }
  userDataCache.gen = gen;
  ...
}
```

`cm.changeGeneration()` 是 CodeMirror 给的「版本号」，每次内容变化就 +1。用它当缓存键，等于「内容变了我才重算」，比记录文本内容比对省事得多。

`astReady` 也要进缓存键：解析器是异步加载的，加载完成那一刻即使代码没变，也应该重新收集一次（换成更准的语法树结果）。

### 9.7 一定要有兜底

```js
userDataCache.names = collectNamesWithRegex(cm.getValue());   // 先按正则算一遍
if (astReady) {
  try {
    const data = collectWithAst(cm.getValue());
    userDataCache.names = data.names;      // 成功才覆盖
    ...
  } catch (e) {
    // 解析器异常时退回正则结果，不影响补全可用性
  }
}
```

解析器可能没加载完（网络慢）、可能因为极端语法抛错。这时补全不能整个失效，正则版本虽然不精确，但足够用。

### 验证

```js
const person = "x";
function calcTotal(items, rate) { return 0; }
try { throw 1 } catch (err) {}

// 然后输入
per      → 候选含 person
calc     → 候选含 calcTotal
err      → 候选含 err
// 在注释里写 // const fake = 1 之后
fa       → 不应出现 fake
```

### 本章 checkpoint

- 知道正则方案为什么不够：它没有语法结构
- 知道 `acorn-loose` 的价值是「残码也能解析」
- 会用显式栈遍历 AST，知道为什么要避免递归
- 会用 `changeGeneration()` 做缓存键
- 记住降级路径：解析失败必须退回正则

---

## 第 10 章 · 补全第三级：成员提示

**本章目标**：`obj.`、`instance.`、`cfg.` 之后能列出可用成员。
**前置**：v9 有语法树了。
**产出**：v10（当前版本）。

### 10.1 成员表和名字表不是一回事

名字表是「有哪些变量」：`person`、`calcTotal`。
成员表是「某个变量有哪些属性」：`person` 的 `name`、`age`。

所以数据结构变成两个：

```js
const names = new Set();      // 全局可用的名字
const members = new Map();    // 变量名 -> 该变量的成员名集合
```

### 10.2 四种来源

**对象字面量**：

```js
case "VariableDeclarator":
  if (node.init.type === "ObjectExpression") {
    addObjectKeys(node.init, node.id.name, members);
  }
```

`addObjectKeys` 遍历 `ObjectExpression.properties`，把每个 `key` 的名字收进去（`keyName()` 负责处理 `Identifier` 和字符串字面量两种键写法）。

**class 的方法与字段**：

```js
function addClassMembers(classNode, varName, classMembers, members) {
  // 收集 classNode.body.body 里的 MethodDefinition / PropertyDefinition 名字
  // 如果 varName 有值（class 表达式），直接挂到该变量上
  // 否则存进 classMembers，等 new 的时候再挂
}
```

类的方法名在 `MethodDefinition.key` 上，字段在 `PropertyDefinition.key` 上。

**`new 自定义类()` 的实例**：

```js
} else if (node.init.type === "NewExpression" && node.init.callee.type === "Identifier") {
  instances.push([node.id.name, node.init.callee.name]);   // 先记下来
}

// 遍历结束后统一挂载
instances.forEach(([varName, className]) => {
  const set = classMembers.get(className);
  if (set) {
    const target = ensureSet(members, varName);
    set.forEach(k => target.add(k));
  }
});
```

为什么先存再挂：`new` 出现的位置可能早于 class 定义，一次遍历走到 `new` 时 `classMembers` 里还没有那个类。攒起来最后处理，顺序就不影响了。

**后补属性**：

```js
const cfg = {};
cfg.newProp = 1;      // 这类赋值也要收
```

```js
case "AssignmentExpression":
  if (node.left.type === "MemberExpression" && !node.left.computed
      && node.left.object.type === "Identifier") {
    const prop = keyName(node.left.property);
    if (prop) ensureSet(members, node.left.object.name).add(prop);
  }
```

`!node.left.computed` 排除了 `cfg[key]` 这种计算属性——键是变量，静态分析拿不到值。

### 10.3 内建实例：从原型现取

`new Date()` 这一类没有「源码里的类定义」，成员表里自然是空的。但它们在运行时是有原型的：

```js
const BUILTIN_CTORS = new Set(["Date", "Array", "Map", "Set", "WeakMap", "WeakSet",
                               "RegExp", "Promise", "Error", "TypeError", "RangeError"]);

function getBuiltinMembers(ctorName) {
  if (builtinMemberCache.has(ctorName)) return builtinMemberCache.get(ctorName);
  const set = new Set();
  const ctor = window[ctorName];
  if (ctor && ctor.prototype) {
    Object.getOwnPropertyNames(ctor.prototype).forEach((n) => {
      if (n !== "constructor") set.add(n);
    });
  }
  builtinMemberCache.set(ctorName, set);
  return set;
}
```

两个好处：不用手写方法清单（浏览器有什么就提示什么），也不会因为版本更新而漏掉新方法。

数组字面量 `const arr = [1, 2]` 也归到 Array：

```js
} else if (node.init.type === "ArrayExpression") {
  builtins.set(node.id.name, "Array");
}
```

### 10.4 查的顺序决定「不会串味」

```js
if (head.endsWith(".")) {
  const ownerMatch = /([A-Za-z_$][\w$]*)$/.exec(head.slice(0, -1));
  if (!ownerMatch) return base;

  let set = data.members ? data.members.get(ownerMatch[1]) : null;   // 先查自己的成员表
  if (!set && data.builtins) {                                       // 查不到才看是不是内建
    const ctor = data.builtins.get(ownerMatch[1]);
    if (ctor) set = getBuiltinMembers(ctor);
  }
  if (!set) return base;                                             // 都没有，交回默认
  ...
}
```

顺序是 **先自己、后内建、都没有就退回默认**。如果反过来先查原型，用户自己定义的对象就会冒出一堆 `toString`、`hasOwnProperty`，把真正的业务字段淹没。

### 10.5 前缀也要过滤

成员列表同样要按已输入的部分过滤：

```js
set.forEach((name) => {
  if (existing.has(name)) return;
  if (prefix && !name.startsWith(prefix)) return;
  existing.add(name);
  list.push(name);
});
```

`cfg.a` 应该只出 `alphaKey` 这种以 `a` 开头的。

### 10.6 明确的能力边界

这套方案不覆盖的情况，写清楚比含糊过去有用：

- **函数返回值**：`getUser().` 没有变量名可查
- **`extends` 继承**：父类方法不在子类 `body` 里
- **深层链**：`obj.a.b.` 只看得到 `obj` 这一层
- **计算属性**：`cfg[key].`
- **静态成员**：`Date.now`、`Array.from` 在构造函数自身上，不在实例原型上
- **作用域遮蔽**：同名的内层变量不影响成员表（表是按名字索引的，没有作用域概念）

要覆盖这些，需要的是一个真正的语言服务（TypeScript Language Service 那类），成本和体积都是另一个量级。

### 验证

```js
const obj = { alphaKey: 1, betaKey: 2 };
obj.        → alphaKey、betaKey

class Foo { constructor(){ this.x = 1 } render(){} }
const f = new Foo();
f.          → render

const cfg = {}; cfg.extraProp = 1;
cfg.        → extraProp

const date = new Date();
date.       → getFullYear、getMonth、toISOString…（47 个）

const arr = [1, 2];
arr.        → length、push、map、filter…

zzz.        → 无候选（退回默认提示）
```

### 本章 checkpoint

- 知道成员表和名字表要分开维护
- 理解「先存 instances 再统一挂载」是为了避开声明顺序
- 理解「先查自己、后查内建」的顺序为什么重要
- 能说清这套方案的能力边界

---

## 第 11 章 · 格式化：Prettier 与它的代价

**本章目标**：一键把代码排整齐。
**前置**：v10。
**产出**：v11。

> 格式化功能在项目初版就有，这里把它单独成章，是因为它牵出了第 12 章的整个加载问题——一个「顺手加上去」的功能，代价比想象的大。

### 11.1 为什么引入 Prettier

自己写格式化器要处理缩进层级、运算符优先级、括号换行、对象/数组尾逗号……没有几百行做不完，而且永远有边界情况。Prettier 是这一个领域的事实标准，直接用它。

用法是「解析 → 打印」：

```js
const formatted = await prettier.format(raw, {
  parser: "babel",
  plugins: [prettierPluginBabel, prettierPluginEstree],
  tabWidth: 2,
  semi: true,
  singleQuote: false
});
```

### 11.2 为什么是 babel 解析器，还要配 estree

Prettier 3 把插件拆了出去，核心包不再自带语法解析能力：

- `standalone.mjs`：格式化引擎本体，不含任何语言支持
- `plugins/babel.mjs`：用 Babel 解析 JS，产出 **Babel AST**（节点名是 `File`、`ObjectProperty` 这一类）
- `plugins/estree.mjs`：把 Babel AST 转成 **ESTree AST**（节点名是 `Program`、`Property`），Prettier 的打印器认的是这种

少了任何一个，`format()` 都会报「找不到 parser」。`estree` 这个名字就是「ESTree 规范」，也是 ESLint 用的那套节点结构。

为什么不用 `acorn` 当解析器？Prettier 不提供 acorn 插件；而 babel 解析器更宽松，能接受一些规范外但常见的写法。

### 11.3 失败路径

```js
} catch (err) {
  appendLog('[格式化失败] 语法错误：' + err.message);
}
```

语法错误的代码不能格式化（解析就过不去），这时必须让用户看到「为什么不行」，而不是静默不动。

### 11.4 代价：加载体积

三个模块加起来 1.5MB 往上，其中 `babel.mjs` 一个就过 MB。

如果把它们写在模块顶部的静态 `import` 里，意味着：**打开页面就要下载并解析这 1.5MB，哪怕用户一次都不点格式化**。实测首次打开时，这三个文件占了首屏下载量的大头，直接拖慢「打开就能用」的体验。

所以本项目改成了按需动态 `import()`，具体做法和取舍放在第 12 章讲。

### 11.5 一个容易忽略的副作用：setValue 会重置视图

第一版就是这么写的：

```js
editor.setValue(formatted);
```

代码短的时候看不出问题。一旦文件有几十行、用户滚到中间点「格式化」，视图会直接跳回第一行——用户失去了刚才看的位置，也不确定格式化到底动了哪里。实测：滚动到 `scrollTop = 1400` 的位置点格式化，返回后变成 `0`。

修法是把视图状态记下来再还原：

```js
const scrollInfo = editor.getScrollInfo();   // 水平 + 垂直滚动位置
const cursorPos  = editor.getCursor();       // 当前光标

editor.setValue(formatted);

editor.setCursor({
  line: Math.min(cursorPos.line, editor.lastLine()),
  ch: cursorPos.ch
});
editor.scrollTo(scrollInfo.left, scrollInfo.top);
```

两个细节值得说：

- **顺序不能反**。`setCursor` 自身会把视图滚到光标处，所以必须先 `setCursor`、后 `scrollTo`，让像素位置最后覆盖。
- **`Math.min` 不能省**。格式化会改变行数，原来的行号可能超出新文档范围，`setCursor` 会报越界或落到末尾。

局限也要说清：格式化会重排缩进和换行，行号只能近似映射，光标落在「同一行的相近位置」，不会精确到字符。要做到精确映射得对前后文本做 diff，代价远大于收益，这个项目没做。

### 验证

1. 输入 `const   a=1`，点「格式化」，变成 `const a = 1;`
2. 输入 `let b={x:1,y:[2,3]}`，格式化后是缩进对齐的多行结构
3. 输入 `function f( {` 这种不完整代码，点格式化，控制台出现 `[格式化失败] 语法错误：…`
4. 打开 DevTools 的 Network，首次加载能看到三个 `unpkg.com/prettier` 的请求

### 本章 checkpoint

- 知道 Prettier 3 必须配 `babel` + `estree` 两个插件，缺一不可
- 知道 `standalone` 不含语言支持
- 记住「静态 import 的东西，不管用不用都会下载」这件事

---

## 第 12 章 · 性能：首屏到底在等什么

**本章目标**：会测量，知道瓶颈在哪，知道有哪些解法以及各自的代价。
**前置**：v11。
**产出**：v12（可选优化，本项目保持现状）。

### 12.1 先测量，再优化

打开 DevTools → Network → 刷新，看三个数：

1. 请求数量
2. 传输字节总量（右下角）
3. 从请求到页面可交互的时间

本项目当前的一次干净刷新（未命中缓存）：**12 个本地请求 + 3 个外部请求**。分布是：

| 类别 | 数量 | 来源 |
| --- | --- | --- |
| CodeMirror 核心 + 模式 | 2 | 本地 `lib/codemirror/` |
| CodeMirror 插件 | 5 | 本地 `lib/codemirror/` |
| CodeMirror 样式 | 2 | 本地 `lib/codemirror/`（`codemirror.css`、`monokai.css`） |
| acorn | 2 | 本地 `lib/acorn/` |
| Prettier | 3 | CDN（unpkg，约 1.5MB） |

体积上的账：CodeMirror 全家桶 0.4MB 左右，acorn 0.3MB 左右，Prettier 1.5MB 左右。**Prettier 一家占了三分之二还多，而它只服务于一个按钮。**

### 12.2 三种脚本加载方式

```html
<script src="a.js"></script>              <!-- 同步：下载完立即执行，会阻塞后面 -->
<script defer src="b.js"></script>        <!-- 等 DOM 解析完再按顺序执行 -->
<script async src="c.js"></script>        <!-- 下载完就执行，顺序不保证 -->
```

- 同步：多个之间互相等待，会拖慢首屏渲染
- `defer`：不阻塞解析，但要等其他资源都就绪
- `async`：谁先下载完谁先执行，**有依赖关系时不能用**

acorn 与 acorn-loose 有先后依赖（`acorn-loose` 读 `window.acorn`），所以是 `defer`，不能 `async`。

再进一步是动态注入：

```js
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("load failed: " + src));
    document.head.appendChild(el);
  });
}

window.addEventListener("load", () => {
  loadScript("lib/acorn/acorn.js")
    .then(() => loadScript("lib/acorn/acorn-loose.js"))
    .catch(() => { /* 加载失败就继续用正则兜底 */ });
}, { once: true });
```

好处是首屏渲染不再和它抢带宽；代价是补全在加载完成前只能用正则结果——反正第 9 章已经写了兜底，这个代价可以接受。

### 12.3 Prettier 的按需加载

把静态 `import` 换成函数内的动态 `import()`：

```js
let prettierBundle = null;
async function loadPrettier() {
  if (!prettierBundle) {
    const [prettier, babel, estree] = await Promise.all([
      import("https://unpkg.com/prettier@3.3.2/standalone.mjs"),
      import("https://unpkg.com/prettier@3.3.2/plugins/babel.mjs"),
      import("https://unpkg.com/prettier@3.3.2/plugins/estree.mjs")
    ]);
    prettierBundle = { prettier, babel, estree };
  }
  return prettierBundle;
}
```

点击时的交互要配合：

```js
formatCodeBtn.onclick = async () => {
  const btnText = formatCodeBtn.textContent;
  try {
    formatCodeBtn.disabled = true;
    formatCodeBtn.textContent = "格式化中…";
    const { prettier, babel, estree } = await loadPrettier();
    const formatted = await prettier.format(editor.getValue(), {
      parser: "babel", plugins: [babel, estree],
      tabWidth: 2, semi: true, singleQuote: false
    });
    editor.setValue(formatted);
  } catch (err) {
    appendLog('[格式化失败] 语法错误：' + err.message);
  } finally {
    formatCodeBtn.disabled = false;
    formatCodeBtn.textContent = btnText;    // 无论成败都恢复
  }
};
```

`finally` 里恢复按钮状态是关键：加载失败、格式化抛错时按钮不能一直卡在「格式化中…」禁用着。

**本项目最终采用的方案：加载时机再往前挪一点。**

上面这版是「点击时才加载」，代价是第一次点格式化要等 1.5MB。改成「页面空闲时在后台预加载」，就不必在点击时干等：

```js
function preloadPrettier() {
  loadPrettier().catch(() => {
    prettierLoading = null;   // 失败后清空，点「格式化」时再试一次
  });
}
if (window.requestIdleCallback) {
  window.requestIdleCallback(preloadPrettier, { timeout: 3000 });
} else {
  setTimeout(preloadPrettier, 800);
}
```

`requestIdleCallback` 在浏览器空闲时才执行，不会和首屏渲染抢时间；`timeout: 3000` 是兜底——如果页面一直不空闲，3 秒后也会启动加载。通常你在写第一行代码的时候，它已经在后台拉完了。

**为什么不用静态 `import`（哪怕是改成本地文件也不行）：**

静态 `import` 一旦有一个模块加载失败，整张模块图就加载失败，内联的 `<script type="module">` 一行都不会执行。实测把 Prettier 的地址换成一个解析不了的域名来模拟断网，结果不是「格式化用不了」，而是**编辑器根本不出现**：

```
readyState = complete
.CodeMirror = false        ← 编辑器没初始化
控制台错误 = ERR_NAME_NOT_RESOLVED ×3
```

改成动态 `import()` 之后，同样的模拟环境下：

```
.CodeMirror = true
点「运行」→ 控制台输出 2
点「格式化」→ [格式化失败] 需要联网加载 Prettier，当前加载失败：...
按钮恢复为「格式化」，编辑器内容不变
```

也就是说，断网时丢掉的只有一个旁路功能，写作和运行不受影响。这个差别比「省不省请求」更要紧。

> **可以直接对照的示例**：`examples/lazy-load/index.html` 是「点击时才加载」的版本（acorn 也延后加载），根目录版本是「后台预加载」。用同一个本地服务打开两个 URL，分别刷新一次数请求数，差别一眼可见：
>
> ```
> /index.html                       首屏 12 个本地请求 + 3 个外部请求（很快出现，后台预加载）
> /examples/lazy-load/index.html    首屏 12 个本地请求 + 0 个外部请求
> ```

### 12.4 缓存：第二次刷新为什么快

CDN 的响应头决定浏览器要不要回源：

```
codemirror: public, max-age=31536000, s-maxage=31536000, immutable
acorn:      public, max-age=31536000, s-maxage=31536000, immutable
prettier:   public, max-age=31536000
```

- `max-age` 一年：这一年内的刷新都不回源
- `immutable`：告诉浏览器「这 URL 的内容永不变化」，连条件请求（`If-None-Match`）都省了

所以「第二次刷新慢」通常不是方案问题，而是缓存被禁（DevTools 勾了 Disable cache）、换了浏览器/设备、或者 URL 版本号变了（本项目验证时加的 `?v=N` 就是为了绕过本地 `index.html` 的缓存）。

注意 `?v=N` 只影响 `index.html` 本身，CDN 的路径没变，缓存照常命中。

### 12.5 本地化：把 CodeMirror 搬到项目里

更进一步的做法是把 CodeMirror 的 10 个文件和 acorn 的 2 个文件下载到项目目录，`index.html` 改用相对路径：

```html
<link rel="stylesheet" href="lib/codemirror/codemirror.css">
<script src="lib/codemirror/codemirror.js"></script>
```

本项目已经这么做了，目录结构见开篇的「外部依赖」一节。实测结果：

- 首屏 12 个请求全部命中本地文件（`127.0.0.1` 或磁盘），一个网络请求都没有；只有 Prettier 那 3 个还走 CDN
- 断网状态下编辑、运行、补全都正常，只有点「格式化」会失败
- `file://` 双击打开的场景同样正常，因为普通 `<script>` 和 `<link>` 不受 CORS 限制

代价也真实存在：

- 项目从「单文件」变成「文件 + 目录」，`.gitignore` 之后要考虑这些文件要不要进版本库（本项目选择进）
- 升级 CodeMirror 版本要手动替换这 12 个文件，没法靠改一个版本号解决
- 仓库体积增加约 770KB

历史备注：`<head>` 里原本还有一行 `theme/default.css`，本地化时才发现这个文件在 CDN 上根本不存在（返回 404），默认主题的样式其实内联在 `codemirror.css` 里，那一行一直是个无效请求，顺手删掉了。

Prettier 为什么不一起搬？三个原因：

1. 体积：`standalone.mjs` 加上 babel 插件约 1.5MB，是 CodeMirror 全部文件的三倍多
2. `file://` 限制：三个模块是 `.mjs`（ESM），改成本地相对路径后，双击打开时会被 CORS 拒绝。即使用动态 `import()` 失败可控，也多了一层「双击场景下格式化永远不可用」的缺陷
3. 影响面：它只在点「格式化」时才用到，本地化的收益远小于前 12 个文件

如果确实想让格式化也能离线，有两类路径：

- **改用 UMD 版本**（`standalone.js` + `plugins/babel.js` + `plugins/estree.js`），用普通 `<script>` 标签加载，通过 `window.prettier` / `window.prettierPlugins` 调用。普通脚本不受 CORS 限制，双击场景也能用；代价是 1.5MB 进仓库、升级要手动替换三个文件、调用方式也要跟着改。本项目评估后放弃了这条路线——收益只是「断网也能格式化」，代价却是仓库翻三倍。
- **维持现状 + 保证优雅降级**（本项目采用的）：Prettier 留在 CDN、用动态 `import()` 加载。断网时只有格式化不可用，编辑器、补全、运行完全正常。README 里也把这一点写明，避免用户以为整个工具都要联网。

### 验证

1. DevTools Network 里数一数：这次刷新除了 `index.html`，有多少个外部请求
2. 勾上 Disable cache 再刷新，看总传输字节
3. 取消勾选再刷新一次，观察请求变成 `(disk cache)`，耗时明显下降
4. （可选）把 prettier 改成动态加载，再数一次请求数，对比首次点格式化时的等待

### 本章 checkpoint

- 会用 Network 面板数请求、看体积，而不是凭感觉判断「慢」
- 知道 `defer` 与 `async` 的区别，知道有依赖时不能用 `async`
- 理解 `max-age` + `immutable` 对二次刷新的意义
- 能说出按需加载和静态引入各自的代价

---

## 第 13 章 · 适配与细节：窄屏、滚动条、文件名

**本章目标**：让工具在手机上能用、在深色背景下看着干净。
**前置**：v12。
**产出**：v13（当前版本）。

### 13.1 移动端：只在窄屏生效

```css
/* ===== 移动端适配：只在窄屏生效，桌面布局不受影响 ===== */
@media (max-width: 768px) {
  .container { width: 100%; padding: 10px 12px; gap: 8px; }
  .header-bar { flex-wrap: wrap; gap: 8px; }
  h2 { font-size: 18px; }
  .btn-group { gap: 6px; }
  button { padding: 8px 10px; font-size: 13px; }
  .console-wrap { height: 150px; }
  #console { padding: 8px 10px; }
  .settings-modal { width: 100%; max-height: calc(100vh - 32px); overflow-y: auto; }
  .CodeMirror-hint { font-size: 14px; }
}
```

几条原则：

- **桌面规则一行都不动**。所有移动端改动都写在这个块里，桌面用户感知为零
- 标题和按钮分两行：`flex-wrap: wrap` 就够了，不用重排结构
- 按键盘的触控区域要够大：`padding: 8px 10px` 比桌面更大，小按钮在手机上点不中
- 设置弹窗限高：`max-height: calc(100vh - 32px)` + `overflow-y: auto`，内容比屏幕高时可以内部滚动，而不是把页面撑开

字号这里有个遗留问题：编辑器字号是从 JS 无条件写入 CSS 变量的（第 7 章），移动端 `@media` 里改不动它。要降就得在 JS 里判断「窄屏且用户没手动设置过」，属于跨层的逻辑，本项目没做。

### 13.2 怎么验证窄屏

调浏览器窗口宽度不可靠（有的环境窗口最小宽度固定），CDP 的设备模拟在某些环境里会报错。更稳的办法是**临时写一个固定尺寸的页面，把首页放进 iframe**：

```html
<iframe src="http://127.0.0.1:8765/index.html" style="width:375px;height:812px;border:0"></iframe>
```

iframe 内部视口就是 375px，媒体查询照常命中，能真实反映手机上的排版。验证完把这个临时文件删掉，不进项目。

### 13.3 滚动条：写对容器才算数

现象：深色编辑器右侧是一条系统默认的浅灰方块，很扎眼。

第一反应是给 `.CodeMirror-scroll` 写 `::-webkit-scrollbar`——**没用**。CodeMirror 5 的滚动条不在 `.CodeMirror-scroll` 上，而在两个专门的 div 上：

```
.CodeMirror-vscrollbar   垂直滚动条（overflow-y: scroll）
.CodeMirror-hscrollbar   水平滚动条（overflow-x: scroll）
```

所以选择器必须落到它们身上：

```css
#console::-webkit-scrollbar,
#cm-editor .CodeMirror-vscrollbar::-webkit-scrollbar,
#cm-editor .CodeMirror-hscrollbar::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

#console::-webkit-scrollbar-track,
#cm-editor .CodeMirror-vscrollbar::-webkit-scrollbar-track,
#cm-editor .CodeMirror-hscrollbar::-webkit-scrollbar-track {
  background: transparent;          /* 轨道不要实心带 */
}

#console::-webkit-scrollbar-thumb,
#cm-editor .CodeMirror-vscrollbar::-webkit-scrollbar-thumb,
#cm-editor .CodeMirror-hscrollbar::-webkit-scrollbar-thumb {
  background-color: #3c3c3c;
  border-radius: 8px;
  border: 2px solid transparent;    /* 透明边框做出「细条」的错觉 */
  background-clip: padding-box;     /* 边框不染色，只留内层 */
}
```

`border: 2px solid transparent` + `background-clip: padding-box` 这个组合值得单独说：滚动条的槽宽是固定的（10px），直接画一个 10px 的圆角色块会显得粗笨。加透明边框后，可见部分只有 10 - 2×2 = 6px，看起来是「细条浮在背景上」。

浅色主题换一套颜色，用 `body.light-mode` 前缀：

```css
body.light-mode #console::-webkit-scrollbar-thumb, ... {
  background-color: #cfcfcf;
}
```

Firefox 不支持 `::-webkit-scrollbar`，它有自己的标准属性：

```css
#console,
#cm-editor .CodeMirror-vscrollbar,
#cm-editor .CodeMirror-hscrollbar {
  scrollbar-width: thin;
  scrollbar-color: #3c3c3c transparent;
}
```

`scrollbar-color` 只有两个值：滑块色、轨道色。能调的比 webkit 少，但至少有细条和配色。

### 13.4 导出文件名

```js
function buildFileName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const date = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
  const time = [pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join("-");
  return `${date}-${time}.js`;
}
```

两个要点：

- `getMonth()` 从 0 起算，必须 `+1`
- 所有数字都要 `padStart(2, "0")`，否则会出现 `2026-1-5-9-8-3.js` 这种排序混乱的文件名

下载本身用 Blob + 临时链接：

```js
const blob = new Blob([code], { type: "text/plain" });
const url = URL.createObjectURL(blob);
const a = document.createElement("a");
a.href = url;
a.download = buildFileName();
a.click();
URL.revokeObjectURL(url);      // 用完释放，否则这块内存挂到页面关闭
```

但这条路有个副作用，13.5 会详细讲：**`a.download` 落地的文件会被浏览器打上「来自网络」标记**，在 Windows 上双击 `.js` 会被拦住。

所以保存优先走 File System Access API，由用户自己选位置，写出的文件不带标记：

```js
const handle = await window.showSaveFilePicker({
  suggestedName: buildFileName(),
  types: [{ description: "JavaScript 文件", accept: { "text/javascript": [".js"] } }]
});
const w = await handle.createWritable();
await w.write(code);
await w.close();
```

要注意三点：

- **必须有用户手势**：这个方法只能在点击事件里调用，无手势时抛 `SecurityError: Must be handling a user gesture`
- **不支持就回退**：Firefox / Safari 没有这个方法，`if (!window.showSaveFilePicker) { 走 Blob 下载 }`
- **用户取消不是失败**：抛 `AbortError` 时直接返回，别再弹一个下载框，否则等于「我点了取消，你帮我下载了」

还有一点容易被忽略：走这条路浏览器**不会**给下载提示，存完屏幕上什么都没发生，用户不知道到底存上没有。所以保存成功后要在控制台补一句：

```js
JR.log("[log] 已保存 " + handle.name);
```

而 Blob 下载那条路不用补——浏览器自己的下载栏就是反馈。

再进一步：光在控制台报一句还不够，因为「等待」这一段完全静默。真实流程是——点了保存 → 设置弹窗还开着 → 系统「另存为」对话框弹出 → 用户选完位置 → 写盘 → 才关弹窗。中间这段时间页面上什么都没变，用户只能干瞪眼，会怀疑是不是卡住了。

所以写入的整个生命周期要盖一层遮罩：

```html
<div class="modal-mask" id="loadingMask">
  <div class="loading-box">
    <div class="loading-spinner"></div>
    <div class="loading-text" id="loadingText">正在保存…</div>
  </div>
</div>
```

```js
var loadingShownAt = 0;
function showLoading(text) {
  loadingText.textContent = text;
  loadingMask.classList.add("show");
  loadingShownAt = Date.now();
}
// 最少显示 300ms：写盘通常只要几毫秒，立刻消失会闪一下，反而像 bug
function hideLoading() {
  var wait = Math.max(0, 300 - (Date.now() - loadingShownAt));
  setTimeout(function () { loadingMask.classList.remove("show"); }, wait);
}
```

三个细节：

- **遮罩要在 `showSaveFilePicker` 调用成功之后才显示**。同步抛错（无手势、Origin 不允许）意味着马上要回退下载，这时候闪一下遮罩纯属噪音，所以 `try/catch` 里的 `return false` 之前不能 show。
- **`z-index` 要高过设置弹窗**（弹窗是 999，遮罩给 9999），否则遮罩压在下面，等于没加。
- **半透明遮罩会被背后的设置项文字干扰**，转圈叠在「死循环保护」那行上很难看。给 `.loading-box` 一个自己的卡片背景（深色 `rgba(30,30,30,0.96)` / 浅色白底 + 圆角 + 阴影），视觉上就和背景分离了。
- 文案用「正在保存…」而不是「正在下载…」：这是写本地文件，不是下载；只有回退分支才是下载，而那条路浏览器有下载栏，不需要遮罩。

`AbortError`（用户点了取消）也要 `hideLoading()`，否则遮罩永远挂在那儿——这类「异常路径忘了收尾」是 loading 遮罩最常见的坑。

### 13.5 一个和代码无关、但用户会问的问题

导出的 `.js` 双击打不开，报「你的 Internet 安全设置阻止打开一个或多个文件」。

先看文件身上有没有 `Zone.Identifier` 这个备用流：

```powershell
Get-Content -LiteralPath "C:\path\to\file.js" -Stream Zone.Identifier
```

典型内容是：

```
[ZoneTransfer]
ZoneId=4
HostUrl=file:///
```

`ZoneId=4` 是「受限制站点」区域——比普通下载（3=Internet）还严格，因为这个文件是从一个 `file://` 页面里下载出来的。Windows 的附件管理器看到「受限制区域 + `.js` 这种脚本扩展名」，就在 `ShellExecute` 交给关联程序之前直接拦下，所以**和你把 `.js` 关联到 PhpStorm 还是 WScript 没关系**。

旧文件这么救：

```powershell
Unblock-File -LiteralPath "C:\path\to\file.js"
```

新的不再出现：用好上面 13.4 的 `showSaveFilePicker`，文件是直接写进文件系统的，没有下载流程，也就没有标记。只有走到 Blob 下载那条回退分支时，标记才会回来。

这类问题值得记住：**用户描述的「代码有问题」，有一半时候问题在路上，不在代码里。**

### 13.6 拖动改控制台高度

控制台固定 200px 看着还行，但看长日志就不够用。想让它能拖，第一反应是 CSS 的 `resize: vertical`——这个属性只对能滚动的盒子有效，给 `.console-wrap` 加上以后右下角会多出浏览器自带的斜纹手柄，位置、颜色、大小都不受控，和这套自定义主题放一起很违和。所以自己实现。

**拖拽条不吃布局**。编辑器和控制台之间本来有 12px 空隙（`.container` 的 `gap`），觉得还宽，就给 `.console-wrap` 加 `margin-top: -4px` 吃掉一半，实际间距变成 8px。条子绝对定位塞进这个 8px 空隙里，既不占高度，也不会改变原有布局：

```css
.console-wrap { position: relative; margin-top: -4px; }
.console-resizer {
  position: absolute;
  top: -8px; left: 0; right: 0; height: 8px;
  cursor: row-resize;
  touch-action: none;   /* 触屏上别让拖动变成滚页面 */
}
```

真正改高度的是 `.console-wrap` 的 `height`，编辑器那边 `flex: 1` 会自动让位，不用管。

**用 Pointer Events 而不是 mousedown**。`pointerdown / pointermove / pointerup` 一套代码同时覆盖鼠标和触摸，配合 `setPointerCapture(e.pointerId)` 之后，鼠标即使拖出条子范围，事件仍然回到这个元素上，不用在 `document` 上挂一堆监听。

**最大高度是这里最大的坑**。最直觉的写法是「视口高度减去控制台当前的 `top`」，但 `top` 会随着拖动一直在变——往上拖，`top` 变小，算出来的上限也跟着变大；越拖越乱。改成拿两个**不动的端点**算：控制台的底边固定在容器底部，编辑区的顶边也固定（padding + 工具栏 + 上方 gap），上限就是两者相减再减掉编辑区最小高度：

```js
var editorTop = container.getBoundingClientRect().top + padTop + header.offsetHeight + gap;
var wrapBottom = wrap.getBoundingClientRect().bottom;
return Math.max(80, wrapBottom - editorTop - 160);
```

同时在 CSS 给 `#cm-editor` 写 `min-height: 160px` 兜底。JS 的估算和真实布局总有几像素出入（负 margin、边框这类细节都可能漏算），让 flex 自己守住底线，比把公式修到完美更省心。

**CodeMirror 得手动 refresh**。它的内部尺寸是按创建时算的，容器变高变矮它自己不知道，滚动区域和光标位置会错。拖动过程中每 `pointermove` 都调 `refresh()` 会掉帧，用 80ms 定时器节流；松手时再刷一次。

**记忆**。松手后把高度写进 `localStorage`（`js_runner_console_height`），刷新时读回来。窗口变小了还要再 clamp 一次，否则可能把编辑区顶没。移动端窄屏本来就只给 150px，所以没手动拖过就别写内联高度，让媒体查询的默认值生效。

**分隔线平时不显示**。第一个版本把拖拽区画成一条贯穿整个宽度的 3px 灰线，随时都在，结果用户第一反应是「这个条好突兀」。改成默认 `opacity: 0`，鼠标进入那 8px 空隙时才淡入一条与容器等宽的 2px 细线，拖动时变绿。宽度之所以要跟编辑区、控制台对齐，是因为短一截会显得像单独挂上去的一颗胶囊，反而更抢眼；整条对齐后它读起来就是「这两块之间的分隔」，视觉上自然得多。

**双击复位**。拖乱了想回默认，不该逼用户一点点拖回去。双击把手直接回到 200px 并写入存储：

```js
bar.addEventListener("dblclick", function () {
  setHeight(JR.CONSOLE_HEIGHT_DEF);
  refreshEditor();
});
```

一个小细节：视觉上画把手的是真 `<span>` 而不是 `::before`。伪元素也能做，但排查时 `getComputedStyle(el, "::before")` 在过渡动画没走完的情况下读到的还是起始值，很容易误判成「样式没生效」——普通元素读起来直接得多。

### 验证

1. 375px 宽度下：标题与按钮分两行、按钮不挤在一起、设置弹窗能滚动
2. 让编辑器滚动起来（放几十行代码），滚动条是深灰细条而不是浅灰方块
3. 切到浅色，滚动条变成浅灰细条
4. 点「导出JS」，弹出系统「另存为」对话框，文件名形如 `2026-11-14-01-20-05.js`
5. 保存后的文件双击能直接打开——它不该带 `Zone.Identifier`；找个不支持 picker 的浏览器（Firefox）再存一次，那个文件会带标记，双击被拦，这是回退分支的已知代价
6. 按住控制台上沿的细线上下拖：高度跟着走，编辑器同步让位，松手后刷新页面高度还在；往下拖到底停在 80px，往上拖到顶编辑区至少剩 160px
7. 平时看不到分隔线，鼠标移到编辑器和控制台之间的空隙才浮出一条与编辑区等宽的细线；双击它回到 200px

### 本章 checkpoint

- 知道媒体查询要包住所有移动端改动，桌面不受影响
- 知道用固定尺寸 iframe 验证窄屏比调窗口可靠
- 记住 CodeMirror 的滚动条在 `.CodeMirror-vscrollbar` 上
- 理解透明边框 + `background-clip` 做出细条的原理

---

## 第 14 章 · 看清代码块范围：左侧竖线与括号配对

**本章目标**：代码嵌套几层之后，让「这段从哪开始、到哪结束」不用靠数括号判断。
**产出**：v14（`js/blockhi.js` + CodeMirror 的 `matchbrackets` 插件）。

### 14.1 问题是「位置感」，不是「语法错误」

`if` 里套 `for`、`for` 里套 `if`、返回对象里再写函数，缩进只能提示层级，提示不了边界：光标停在中间某行时，人得往上往下各扫一遍，数着花括号才知道自己在第几层。

这类需求有三条常见路线，成本和效果差别很大：

1. **配对括号高亮**：光标贴近某个括号，配对的那个同时亮起来。CodeMirror 官方就有现成插件，代价最小。
2. **标出当前块的范围**：光标在哪一块里，就把这一块的上下沿标出来。这才是直接回答「我在哪一块里」。
3. **彩虹括号**（Bracket Pair Colorizer 那种）：按嵌套深度给每一层括号不同颜色。视觉最花哨，但在 CodeMirror 5 上要用 overlay 重写整段渲染，还会和 monokai 自带的语法着色互相打架，收益不抵风险，不做。

路线 2 第一版做的是「悬停整块染色」：鼠标停在哪个块上，整块铺一层淡绿底。写完自己用了两天就废弃了——**鼠标一动色块就跟着跳**，在一段代码里找东西时视线一直被拽走，比没有这个功能更累。

改成「跟光标走」就稳了：点一下（或方向键移过去），竖线才出现；鼠标怎么晃都不动。人只在真的要切换位置时才移动光标，所以这条线是安静的。

### 14.2 第一步：把 matchbrackets 装进来

CodeMirror 5 的插件都在 `lib/codemirror/` 里（本项目已全部本地化），从同版本的包里补一个文件即可，注意版本要和 `codemirror.js` 对齐，否则 API 细节会错位：

```html
<script src="lib/codemirror/comment.js"></script>
<script src="lib/codemirror/matchbrackets.js"></script>
```

然后在编辑器初始化里打开：

```js
CodeMirror.fromTextArea(textarea, {
  // ...
  matchBrackets: true
});
```

插件会给配对的括号加上 `CodeMirror-matchingbracket` 类。坑在于主题：monokai 里这个类只改 `color: #0b0`，而括号本身的颜色是浅灰白，绿字在深色背景上几乎看不出变化。所以要自己覆盖一次，并且必须带 `!important` 才压得住主题：

```css
div.CodeMirror span.CodeMirror-matchingbracket {
  color: inherit !important;
  background: rgba(74, 222, 128, 0.28);
  box-shadow: 0 0 0 1px rgba(74, 222, 128, 0.7);
  border-radius: 2px;
}
```

着色、再套一圈描边，两个动作叠加才够醒目——纯改文字颜色的方案在暗色主题下基本等于没做。

### 14.3 第二步：找出「光标所在的最小块」

既然项目里已经有 acorn（补全在用），就不必再引依赖：把源码解析成语法树，找包含光标位置的那个最小块。

遍历不必全树递归。只从根往下走「范围包含光标位置」的分支，其余分支直接跳过——文件再大，路径也只有嵌套深度那么长：

```js
function findBlock(ast, pos) {
  var best = null;
  var stack = [ast];
  while (stack.length) {
    var node = stack.pop();
    if (pos < node.start || pos > node.end) continue;   // 不包含就整枝跳过
    // 把包含 pos 的子节点压栈
    // ...
    var cand = toCandidate(node);
    if (cand && (!best || cand.end - cand.start < best.end - best.start)) best = cand;
  }
  return best;
}
```

`toCandidate` 负责把节点翻译成「要画线的一段范围」，两条规则值得单独说。

**一、花括号类节点直接可用。** `BlockStatement`（函数体、`if`/`for` 的花括号体）、`ObjectExpression`（对象字面量）、`ClassBody`、`SwitchStatement` 的范围本身就是一个完整的块，直接取 `node.start` 到 `node.end`。`switch` 不必特殊处理——它的 `cases` 是数组不是块，但整节点的范围正好从 `switch` 到 `}`，拿来标范围正合适（顺手省掉了「向后扫 200 个字符找 `{`」那段代码）。

**二、带「头」的语句要从关键字算起。** 光标停在 `for (var i = 0; ...)` 这一行时，语法树里包含该位置的最小节点是 `ForStatement` 而不是它的 `BlockStatement`（`for` 这个关键字在 body 之前）。只认块节点的话，落在头部会标成**外层**那块，正好不是用户想看的那一块。所以对 `if` / `for` / `for-in` / `for-of` / `while` / `do-while` / 函数声明和函数表达式，范围取「关键字 → `body.end`」。

**这里踩了一个很值的坑：`IfStatement` 没有 `body` 属性。** ESTree 里 `if` 的两个分支叫 `consequent` 和 `alternate`，按 `node.body` 取会拿到 `undefined`。第一版统一取 `node.body`，于是所有 `if` 块都被跳过了——光标停在 `if` 头上时，标出来的是外面那层 `for`。表面看「功能正常」，实际每个 `if` 都少了一级，只有嵌套三层以上才看得出来：

```js
var body = node.type === "IfStatement" ? node.consequent : node.body;
```

写这种「按节点类型取字段」的代码，最稳的办法是先打印一遍真实结构，别凭记忆写字段名。

### 14.4 第三步：怎么把范围画出来

第一版是给整块铺底色，两条路都试过：

- `markText(from, to, {className})`：多行标记的背景**按每行文字宽度绘制**，一行长一行短，右边缘锯成犬牙。
- `addLineClass(line, "background", cls)`：整行铺满，边界是直的，但整块泛色本来就不是想要的观感（见 14.1）。

最后选的是「不碰文本，只画一条线」：在 `.CodeMirror-sizer` 里放一个绝对定位的 `div`，位置按字符坐标算出来：

```js
var fromPos = editor.posFromIndex(cand.start);
var endPos = editor.posFromIndex(cand.end);
var cTop = editor.charCoords(fromPos, "window");
var cBot = editor.charCoords(endPos, "window");
var box = sizer.getBoundingClientRect();

guide.style.top = Math.round(cTop.top - box.top) + "px";
guide.style.height = Math.round(cBot.bottom - cTop.top) + "px";
```

三个理由让这条线比底色好：

1. **不动任何字符**，不插标记、不改换行，和光标、选区、自动补全、折叠都不打架。
2. **滚动免费**：`div` 挂在 `sizer` 里，`sizer` 本身随内容一起走，滚动时线自动跟着，不需要每次滚动都重算（只有重排、改字号时要重算）。
3. **视觉重量可控**：3px 竖线 + 一点点外发光，比整块淡色底安静得多，但「从第几行到第几行」一样清楚。

坐标的两个细节：

- **起点取字符位置，不取行首。** 一行太长会折成两行显示，`{line: fromLine, ch: 0}` 拿到的是这一行**第一个显示行**的顶部；块可能从折行后的第二行才开始，线就会高一截。用 `posFromIndex(cand.start)` 才对得上。
- **终点同理**，用 `posFromIndex(cand.end)` 的 `bottom`。这也顺带解释了为什么 acorn 的 `end` 是「右开」的却不用 `-1`：线要盖到 `}` 那一行的下沿，`end` 正好落在这行的末尾。

还有一处：左侧列用 `{line: fromLine, ch: 0}` 的 `left` 再往左偏 3px，让线正好站在行号与代码之间，不压住任何一个字符。

### 14.5 第四步：让它不捣乱

一个跟着光标跑的东西，最容易死在「每次移动都重新解析」和「坐标算旧了」这两件事上。

**缓存语法树。** 用 `editor.changeGeneration()` 做版本号，内容没改就复用上一次的树，改一个字才重新解析（400 行的文件解析约 9ms，不需要更细的优化）。

**容错兜底。** 边写边解析，语法不完整是常态。`acorn.parse` 抛错就退回 `acorn.loose.parse`，让写了一半的函数也能标范围；两个都失败就当没有树，安静地不画线。

**只在换块时重新找块。** `cursorActivity` 每敲一个字都会触发，每次拿整棵树找一遍块没必要。用 `changeGeneration()` 挡掉重复解析之后，找块本身也只在「内容改了」或「光标动了」时做，其余时间只是对位。

**位置靠逐帧对位，不靠事件猜时机。** 这一条是被一个真 bug 逼出来的：折叠一段代码后，左侧的线没有跟着收起来；展开后也没有重新展开。原因不是没监听，而是**监听了也量早了**——折叠会改变行的显示高度，而 CodeMirror 的行高缓存是过一拍才更新的，`fold` / `unfold` / `refresh` 事件里调 `editor.refresh()` 之后再量，拿到的仍是旧高度。

试过「事件 + 下一帧」「事件 + 120ms 再来一次」，都只是碰运气。最后的做法是：**有块可标的时候，每帧重新量一次位置**（`requestAnimationFrame` 链），没变化就不写样式。测量本身很便宜（三次 `charCoords` + 一次 `getBoundingClientRect`，数据都在 CodeMirror 的缓存里），但换来的是「任何原因导致的重排都会在下一帧被纠正」——折叠、展开、换字号、拖窗口、滚动、字体加载完，全都不用单独处理。

一直 60fps 空转毕竟费电，所以加了个降频：任何事件（滚动、折叠、改字号…）之后连续对 20 帧，然后降到每 250ms 一次。反正位置不会无缘无故变，真变了下一个 250ms 也会被抓住。

**降频机制自己也会拖慢对位。** 第一版写的是「有事件就把额度拉满 20 帧，然后如果已经有帧或定时器在跑就直接返回」：

```js
if (rafId || idleTimer) return;   // ← 提速请求被吞掉了
```

空闲时 `idleTimer` 几乎一直挂着，所以点击折叠后这一行直接 return，逐帧的额度压根没启动，只能等那 250ms 的轮询——代码瞬间收起，竖线最多要等半秒才跟上，肉眼就是「慢半拍」。

正确的做法是反过来的：**事件来了先撤掉降频定时器、先当场对一次位，再无条件启动逐帧**。当场那次量到的可能还是旧行高（见上面那段），但写进去的值和屏幕上的一样，不会闪；真正的修正由随后的一两帧完成。改完之后实测折叠/展开的当帧（<16ms）竖线就已经到位。

**光标不在任何块里就隐藏**，比如停在顶层的 `console.log(...)`——没有块可标，画一条零长度的线只会像个瑕疵。

### 验证

1. 光标点在任意 `{` 上，配对的那个 `}` 同时出现绿色底 + 描边；点到不配对的括号上，变成红色（`CodeMirror-nonmatchingbracket`）

2. 点进 `for (var i = 0; i < a.length; i++) {` 这一行，竖线从 `for` 那一行画到它的 `}`；点进 `if` 体内，竖线缩到 `if` 这一块——说明选的是最小包含块，而不是外层

3. 点 `function` 那一行，竖线覆盖从函数头到最后一个 `}`

4. 点对象字面量 `{ total: ..., len: ... }`（折成两行显示的那行），竖线正好盖住这两行

5. 点顶层的 `console.log(...)`，竖线消失

6. **鼠标在正文里随便晃，竖线一动不动**（这是这一版和上一版的关键差别）

7. 把代码写残（少一个 `}`），仍然能画线——说明 loose 兜底生效

8. 滚轮滚动、拖选区、切到浅色主题：竖线始终贴着那几行，颜色换成深绿，不压住文字

9. 点行号的折叠箭头把这块折起来，竖线在当帧就跟到折叠后的那一行（不能有肉眼可见的延迟）；再展开，竖线又回到整块范围（这一条最容易坏，改完要复测）

### 本章 checkpoint

- 知道 `matchbrackets` 只解决「光标附近这一对」，整块边界要靠语法树算
- 知道「最小包含块」的遍历只需沿包含光标位置的路径往下走
- 记住 `IfStatement` 用 `consequent`/`alternate`，没有 `body`（这个坑会让所有 if 块静默丢失）
- 知道折行显示时坐标要取字符位置，不能取行首
- 知道 `fold` / `refresh` 里量到的行高可能是旧的，浮动层的对位不能只信事件时机，要给一帧一帧的对位兜底
- 知道「不碰文本、只画一条线」比给文本铺底色更不容易和编辑器其它功能打架

---

## 第 15 章 · 代码折叠：让长文件只剩骨架

**本章目标**：写完一个几百行的脚本时，把不关心的部分收起来，只看函数签名和关键几行。
**产出**：v15（`foldcode` / `brace-fold` / `comment-fold` / `indent-fold` / `foldgutter` 五个插件）。

### 15.1 折叠是三个独立的东西

很多人以为「折叠」是一个功能，其实在 CodeMirror 5 里它是三件拼起来的事：

1. **找范围**：从第几行收到第几行？这是 `rangeFinder`，由 `brace-fold`（花括号）、`comment-fold`（注释块）、`indent-fold`（按缩进）分别提供，通过 `registerHelper("fold", 名字, 函数)` 注册。
2. **执行折叠**：把那几行替换成一个占位符，这是 `foldcode`，它提供 `cm.foldCode()` 和几个命令（`fold` / `unfold` / `foldAll` / `unfoldAll`）。
3. **入口**：让用户点得到，这是 `foldgutter`，它在行号旁边加一条槽，给能折叠的行画小箭头。

所以五个文件缺一不可，而且顺序不能反：

```html
<script src="lib/codemirror/foldcode.js"></script>
<script src="lib/codemirror/brace-fold.js"></script>
<script src="lib/codemirror/comment-fold.js"></script>
<script src="lib/codemirror/indent-fold.js"></script>
<script src="lib/codemirror/foldgutter.js"></script>
```

### 15.2 默认不会挑助手，得说清用哪个

`foldcode` 的默认 `rangeFinder` 是 `CodeMirror.fold.auto`，它的逻辑是：看当前模式有没有声明 `fold` 字段，有就用对应名字的助手。而 `javascript.js` 里正好写了：

```js
fold: "brace"
```

所以 `brace-fold` 自动生效，不用手写：JS 的花括号块天然可折。这一步不用改代码，但要知道它为什么能用——否则换成不认识 `fold` 字段的模式（比如纯文本）时，会困惑于「为什么箭头不出现」。

真正要改的是编辑器配置，把槽加出来：

```js
gutters: ["CodeMirror-linenumbers", "CodeMirror-foldgutter"],
foldGutter: true,
foldOptions: {
  widget: "⋯",                     // 折起来后的占位符，默认是 ↔，太跳
  rangeFinder: CodeMirror.fold.auto
}
```

`gutters` 是个数组，顺序就是显示顺序——放在 `CodeMirror-linenumbers` 后面，箭头才会出现在行号右侧而不是把行号挤走。

### 15.3 默认箭头必须换掉

插件自带的 `foldgutter.css` 只做了三件事：槽宽 `.7em`、箭头用 `::after` 画 `▾` / `▸`、`cursor: pointer`。剩下的全交给主题，而 monokai 不管这条槽，结果就是深色背景上一片看不到的箭头。

另外它默认把占位符写成 `↔`（双向箭头），还带一层紫色 `text-shadow`，和这套绿灰配色完全不搭。所以两处都要覆盖：

```css
/* 1) 占位符：改成 ⋯，用描边小胶囊包起来 */
.CodeMirror-foldmarker {
  color: #4ade80;
  background: rgba(74, 222, 128, 0.14);
  border: 1px solid rgba(74, 222, 128, 0.4);
  text-shadow: none;          /* 插件自带的那层紫光必须清掉 */
}

/* 2) 箭头：平时半透明，鼠标进槽才变亮，指到具体那一行变绿 */
.CodeMirror-foldgutter .CodeMirror-guttermarker-subtle {
  color: rgba(248, 248, 242, 0.32);
}
.CodeMirror-foldgutter:hover .CodeMirror-guttermarker-subtle {
  color: rgba(248, 248, 242, 0.55);
}
.CodeMirror-foldgutter .CodeMirror-guttermarker-subtle:hover {
  color: #4ade80;
}
```

为什么默认要淡？因为每层嵌套都有一个箭头，代码稍微复杂一点就是满屏 `▾`，比正文还抢眼。淡到「扫一眼能发现、读代码时看不见」的程度才合适；折起来的那一行则反过来要显眼（`.CodeMirror-foldgutter-folded` 用不透明绿），提示这里藏了内容。

注意 `foldgutter` 给每个箭头都加了 `CodeMirror-guttermarker-subtle` 类，如果我们想让它彻底隐形再用别的方式浮现，也是在这个类上做——但完全不显示会让人根本不知道能折，所以选了半透明而不是透明。

### 15.4 一个必须知道的限制：`{` 得在行尾

`brace-fold` 有个历史遗留的判断：它只在「开括号是该行最后一个非空字符」时才认为这行可折。所以

```js
function demo(a) {        // ✅ 有箭头
return { a: 1, b: 2 };    // ❌ 没有箭头
```

第二行的 `{` 后面还有内容，CM 不会给它画箭头。这不是 bug，是 CM5 一直以来的行为（老版本编辑器普遍这么做）。想折它，只能先把对象拆成多行——格式化功能正好会这么做，两者配合起来是顺的。

### 15.5 和「标出当前块」的相处

折叠槽刚加上时，上一章的块高亮还是「跟鼠标走」的版本，监听挂在编辑器容器上，行号和折叠槽也在容器里——点折叠箭头时整块会先闪一下色。当时在 `mousemove` 里判了一下 `e.target.closest(".CodeMirror-gutters")`，把 gutter 排除掉。

后来块标范围改成「跟光标走」（见 14.1 的取舍），`mousemove` 监听整个删掉了，这个坑自然消失：折叠槽上的点击不会再触发任何范围标线，两者互不干扰。

留下的经验是：**给编辑器加的浮动层，监听范围越小越好。** 挂在 wrapper 上省事，但那片区域还包括行号、折叠槽、滚动条和若干装饰元素，早晚要为它写排除逻辑。

### 15.6 开关：为什么撤列之前要先展开

折叠槽是常驻 UI，总有人不想要。做成设置开关只需要两步——存一个标记、改两个 option：

```js
JR.setFold = function (on) {
  if (on) {
    editor.setOption("gutters", ["CodeMirror-linenumbers", "CodeMirror-foldgutter"]);
    editor.setOption("foldGutter", true);
  } else {
    editor.execCommand("unfoldAll");     // 关键：先展开
    editor.setOption("foldGutter", false);
    editor.setOption("gutters", ["CodeMirror-linenumbers"]);
  }
  editor.refresh();
};
```

顺序不是随便排的，两个方向各有一个约束：

- **关闭时要先 `unfoldAll`。** 折叠状态是文档上的 mark，撤掉 gutter 并不会撤掉它。如果不先展开，关掉开关后会留下一段「看不见但还在」的折叠——用户既点不到箭头，也不知道内容去哪了，唯一的办法是手动再打开开关，很怪。
- **开启时要先加列、再开 `foldGutter`。** `foldGutter` 打开时会立刻 `updateInViewport()`，给可折叠的行 `setGutterMarker`；如果这时 `gutters` 里还没有 `CodeMirror-foldgutter`，就会直接抛「No gutter named …」。关闭时反过来，先关 `foldGutter` 让它自己 `clearGutter` 干净，再撤列。

另一个可感知的细节：撤掉 14px 的列之后正文会整体左移。这个位移没法避免（除非留一条空列，反而更浪费），但它只在切换那一刻发生，不影响阅读。

### 15.7 快捷键有，但得让人发现

四个命令早就绑上了（`Ctrl+Shift+[` / `]` 收放光标所在块，`Ctrl+Alt+[` / `]` 全部收放），但根本没被发现——用户在这个项目上用了好几版，还是问「能不能加个折叠快捷键」。**功能不存在是产品问题，功能存在但没人知道是设计问题**，后者更常见。

CM 的折叠槽是它自己渲染的，没有「渲染完这一行」的钩子，也没法在 option 里加 `title`。能用的两个时机：

```js
// 1. 鼠标移进这一列时按 class 补 title —— 浏览器要停半秒才弹提示，够用
//    监听挂在 window 的捕获阶段，再用 contains 把范围收回到编辑器（为什么不能挂 wrapper 见 15.8）
window.addEventListener("mouseover", (e) => {
  if (!wrapper.contains(e.target)) return;
  setFoldTitle(e.target);
  if (e.target.parentNode) setFoldTitle(e.target.parentNode);
}, true);

function setFoldTitle(el) {
  if (!el || !el.classList) return;
  if (el.classList.contains("CodeMirror-foldgutter-open")) el.title = "收起这一段（Ctrl+Shift+[）";
  else if (el.classList.contains("CodeMirror-foldgutter-folded")) el.title = "展开这一段（Ctrl+Shift+]）";
}
```

```js
// 2. 折过之后 class 从 open 变 folded，title 得跟着换，不然说的是反的
var scheduleHold = function () {
  requestAnimationFrame(() => { holdView(); refreshFoldTitles(); });
};
```

第二点是容易被忽略的 bug 来源：鼠标停在箭头上点一下，那一行从 `open` 变成 `folded`，元素是同一个 DOM（只换了 class），`title` 不会自己更新——手快的用户会看到「收起这一段」的提示，点完却变成了展开。所以折叠事件里要把可见的标记全部重设一遍。

设置面板那行说明也补上了快捷键。这里有个排版细节：`Ctrl+Alt+[ / ]` 如果允许在中间折行，会断成「Ctrl+Alt+[ /」+「]」，很难看，所以用 `<span class="kbd">` 包起来配 `white-space: nowrap`。

### 验证

1. 默认代码里 `function` / `for` / `if` 三行都有小箭头，行号没被挤歪，箭头是灰的、不刺眼

2. 点最外层箭头，整段收成 `function demo(a) { ⋯ }`，该行箭头变绿；点 `⋯` 或再点箭头都能展开

3. 鼠标扫过折叠槽，正文不被染色；从正文直接滑进槽里，之前的色块立刻消失

4. `return { ... }` 这种 `{` 在行中的写法没有箭头（符合预期，不是坏了）

5. 缩进乱掉、花括号不配对时（比如只写了上半截），对应行没有箭头，也不会报错

6. 切浅色主题复查：箭头和 `⋯` 都是深绿，在白底上不糊

7. 折叠后刷新页面，折叠状态不保留（当前只存代码和设置，不存折叠状态，属于有意为之——下次打开看到完整代码更安全）

8. 设置里关掉「代码折叠」：折叠槽整列消失、已折的段落自动展开；再打开，箭头立刻回来；刷新页面后开关状态还在

9. 鼠标停在任意小箭头上，半秒后浮出提示「收起这一段（Ctrl+Shift+[）」；点一下收起来，鼠标不动再停一会儿，提示变成「展开这一段（Ctrl+Shift+]）」

10. 光标停在某个 `if` 块里按 `Ctrl+Shift+[`：只折这一段；再按 `Ctrl+Shift+]` 展开

11. 设置面板「代码折叠」那行说明里的两段快捷键完整显示，不会在中间折行

### 15.8 为什么 `Ctrl+Shift+[` 按不出来

快捷键早就写在 `extraKeys` 里，`Ctrl+Alt+[` 一按就折，偏偏 `Ctrl+Shift+[` 完全没反应。两个坑叠在一起：

**坑一：CM 的按键名不是键盘上印的那个。** CM 把一次按键拼成 `Shift-Ctrl-{` 这种名字去查表，拼的是 `event.key` 而不是物理键位。按住 Shift 时 `[` 的 `event.key` 变成 `{`，于是名字成了 `Shift-Ctrl-{`，和表里写的 `"Ctrl-Shift-["` 永远对不上。`Ctrl+Alt+[` 好使，是因为 Alt 不改变字符。所以方括号这类键不能靠字符名认，要认 `event.code`（`BracketLeft` / `BracketRight`，跟 Shift、跟键盘布局无关），并且自己接管：

```js
window.addEventListener("keydown", (e) => {
  if (!wrapper.contains(e.target)) return;        // 只在编辑器里生效
  if (!(e.ctrlKey || e.metaKey)) return;
  var isLeft = e.code === "BracketLeft" || (!e.code && (e.key === "[" || e.key === "{"));
  if (!isLeft) return;
  if (!(e.shiftKey && !e.altKey)) return;
  e.preventDefault();                              // 否则 "{" 会被打进正文
  e.stopPropagation();
  editor.execCommand("fold");
}, true);
```

**坑二：挂在 `wrapper` 上的监听收不到这把按键。** 想当然地把 `keydown` 挂在 `editor.getWrapperElement()` 上（捕获阶段），实测永远不触发：CM 的输入框处理过这些键之后，事件到不了外层的 wrapper。表现为「`prevented` 已经是 true，光标位置也对，但从来没折」。可靠的做法是挂 `window` 捕获阶段，再用 `wrapper.contains(e.target)` 把范围收回来——点工具栏、点设置面板都不会误触。同一个坑在折叠槽的 `mouseover`、以及折叠前记滚动位置的 `snapshotTop` 上都踩过，一并挪到了 window。

判断修好没有，别只看「有没有反应」，要同时看三个数：`document.querySelectorAll(".CodeMirror-foldmarker").length` 变成 1（折了）、`editor.getValue().length` 没变（没把 `{` 打进正文）、`getScrollInfo().top` 没跳（视野没被顶走）。

### 15.9 光标停在块中间也得折得动

上一节的快捷键修好后，用户又提了一句：得先把光标放到 `{` 后面才折得上，光标停在块里某一行按快捷键毫无反应。

原因是 CM 自带的 `fold` 只从**光标所在行往前一行**找 `{`（`CodeMirror.fold.brace` 内部只往上找一行就放弃），光标在块中间时它找不到范围，于是什么都不做。而用户的直觉是「折我在的这一块」，根本不会想到还要先挪光标。

改法是把「在光标处折一下」换成「折光标所在的这一层」：

```js
// 从光标行往上把包住光标的每一层都收进来，由内到外挑第一个还没折的
for (var line = cur.line; line >= 0; line--) {
  var text = editor.getLine(line);
  var idx, from = 0;
  while ((idx = text.indexOf("{", from)) >= 0) {
    add(CodeMirror.fold.auto(editor, CodeMirror.Pos(line, idx + 1)));
    from = idx + 1;
  }
  var comment = text.indexOf("/*");
  if (comment >= 0) add(CodeMirror.fold.auto(editor, CodeMirror.Pos(line, comment)));
}
list.sort((a, b) => cmpPos(b.from, a.from));   // 内层优先
```

三个细节值得记：

1. **必须按「已折的跳过」来挑，不能直接调 `foldCode`。** CM 的 `fold` 命令在已经折好的位置是**切换**语义。手快连按两下 `Ctrl+Shift+[`，第二下会把刚折的又展开，看起来像快捷键抽风。所以先收集这一层的所有候选范围，由内到外挑第一个「还没折」的，连按就自然变成先折里面、再折外面。
2. **找不到可折的块就什么都不做**，不要退回 CM 的 `fold` 命令（原因同上，那个是切换）。
3. **展开也要放宽。** CM 的 `unfold` 只认「光标正好在折叠的起始行」，可折完之后 CM 会把光标挪到 `}` 那边，接着按 `Ctrl+Shift+]` 就展不开了。这里改成按标记找：光标落在哪条折叠标记里就展开哪条；不在任何折叠里就展开离光标最近的那条——连按就是一层一层往外拆，和折叠对称。

验收就得按真实手感走：光标停在 `if` 块中间按 `[`，折的是 `if`；再按，折外面那层 `function`；再按，什么都不发生（不会把刚折的展开）；按两下 `]`，一层一层还回来。同时 `editor.getValue()` 的长度全程不变。

### 本章 checkpoint

- 知道折叠 = 找范围（rangeFinder）+ 执行（foldcode）+ 入口（foldgutter），三者分开
- 知道 JS 能折是因为 `javascript.js` 里写了 `fold: "brace"`
- 知道 `foldgutter.css` 只给了骨架，配色得自己补，默认的 `↔` 要换
- 知道 `brace-fold` 要求开括号在行尾，行中的 `{` 折不了
- 知道 gutter 里的事件会冒泡到编辑器容器，浮动高亮要主动排除这一列
- 知道撤掉折叠列之前必须先 `unfoldAll`，否则会留下看不见的折叠内容
- 知道折叠槽没有渲染钩子，提示只能靠 `mouseover` 补 + 折叠后重设（class 变了 title 不会自己更新）
- 知道「功能有但没人发现」要用就近提示解决，不是再加一套快捷键

---

## 第 16 章 · 末尾留白：折叠时别让视野乱跳

### 16.1 现象：折一刀，整屏往下掉

第 15 章的折叠做完之后，用户报了一个很具体的现象：代码滚到最下面，点折叠收掉最后一个函数，**屏幕上剩下的代码整体往下蹿了一截**。

原因不在折叠，在滚动条。折叠让被收起的行不再参与排版，内容总高度一下子变矮；浏览器这时会把 `scrollTop` 夹到新的最大值。如果折叠前你已经滚到了底部，那么 `scrollTop` 就被迫减少，减少的量正好等于折掉的高度——看起来就是「代码跑到底部去了」。

真正缺的东西是**最后一行下面没有可滚动的空间**，任何一点高度变化都只能从可视内容里扣。

### 16.2 对照 VS Code：空白也算滚动内容

VS Code 有一项 `scrollBeyondLastLine`（默认开）：最后一行下面永远留一大块空白，而且这块空白是真真正正的可滚动区域，可以一路滚到「末行贴顶」。

于是折叠掉几十行时，只是消耗掉这块留白，`scrollTop` 根本不用变，画面不动。**这不是折叠算法聪明，是下面有缓冲。**

CodeMirror 5 没有这个选项（CM6 才有），但它的滚动高度是这么算的：

```js
var docH = Math.round(cm.doc.height + paddingVert(cm.display));   // paddingVert = mover 高 - lineSpace 高
```

也就是说，`.CodeMirror-lines` 的上下内边距会被算进滚动高度。所以只要给它加 `padding-bottom`，最后一行下面就凭空多出一段可滚动空白：

```css
.CodeMirror-lines {
  padding-bottom: calc(var(--cm-tail, 4px) + 4px);
}
```

高度用 CSS 变量 `--cm-tail` 注入，具体值由 JS 按 **视口高 − 一行行高** 算，拖动控制台分隔条、改窗口大小都会跟着变。

一开始这里写的是「视口高的 95%」，但百分比是个近似手段，真正想要的是「滚到最深时顶部正好停在最后一行」。而这里的字号可以在 12–48px 之间调，行高跟着从 17px 变到 65px——同一个百分比在不同字号下留出的行数完全不同，最后一行有时候整行看不见、有时候又空出一大截。所以算的时候得按行算：

```js
var lh = lineHeight();                              // 行高跟着字号走
var base = Math.max(0, Math.round(h - lh - 8));      // 视口高减一行；8 是 .CodeMirror-lines 上下各 4px
```

那个 `-8` 要解释一下：`.CodeMirror-lines` 本来就有上下各 4px 内边距，它们也是 `paddingVert` 的一部分、已经算进了滚动高度，所以留白里得把这 8px 扣掉，否则会多滚 8px、最后一行被顶掉一截。

只靠公式还差一点点：CM 记的总高和实际排版高度并不严格相等（45px 字号、64 行的文件，`getDoc().height` 比 `行数 × 行高` 多出 65px 左右），误差会直接变成「末行被顶出去半行」。所以估完还要**实测校正**——不靠猜总高，而是问 CM 两个数：

```js
var bottom = editor.charCoords({ line: last, ch: 0 }, "local").bottom;  // 末行底部的真实内容坐标
var over = bottom - lh - (sc.scrollHeight - sc.clientHeight);          // 想滚到哪 vs 现在能滚到哪
tailBase += over;                                                       // 差多少，留白补多少
```

校正只做 2–3 轮就收敛（第一轮基本到位，第二轮抹掉取整误差），并且 `charCoords` 给的是内容坐标、`scrollHeight` 是 DOM 的，**全程不需要真的滚动**，不会闪一下。最后一轮判定用 `Math.abs(over) <= 1` 收手。

`lineHeight()` 取的是 CodeMirror 自己量的行间距（`heightAtLine(3) − heightAtLine(2)`），行数太少时退回 `defaultTextHeight()`。这里有个坑：**前几行如果有折行**，这两个高度之差是好几行的高度，不能当行高用，所以还要跟 `defaultTextHeight()` 比一下，差得不多才采信。

改完必须 `editor.refresh()`：滚动高度是 CM 自己缓存着算的，不刷新它还按老数值卡滚动。

拖控制台分隔条时会连着触发几十次，所以估算是每次都做，校正只在停手 120ms 后做一次（`measureTail(immediate)` 的两个分支），改字号这种一次性动作则立刻校正。

### 16.3 光有留白还不够

留白能解决绝大多数情况，但不是全部。折叠掉的高度一旦超过「当前滚动位置到最大滚动位置的距离」，仍然会被夹，还是跳。

所以折叠后还要对一次位：**折叠前记下滚动位置，折叠后如果被压下去了，就让留白把差值补回来**——消失的高度由空白替它兜底，剩下的代码原地不动。

两个细节决定这段代码能不能稳住：

```js
var holdView = function () {
  var clientH = editor.getScrollInfo().clientHeight;
  var sc = editor.getScrollerElement();
  if (tailExtra) { tailExtra = 0; applyTail(); editor.refresh(); }   // 先退回基础留白
  for (var i = 0; i < 4; i++) {
    editor.scrollTo(null, lastTop);
    var short = Math.round(lastTop - sc.scrollTop);                  // 真实 DOM 里差多少
    if (short <= 1) return;
    if (tailExtra + short > clientH) { /* 补一屏都兜不住，放弃 */ return; }
    tailExtra += short;
    applyTail();
    editor.refresh();
  }
};
```

- **先退回基础留白，再按需补。** 展开时内容变高，滚动条自然放开，视野自己就回来了；如果只加不减，来回折几次留白就会一路涨上去，再也回不到原样。
- **用真实滚动位置判断，不猜内容高度。** `getDoc().height`、`getScrollInfo().height` 这些数值在折叠那一拍是**旧**的（CM 的排版和缓存晚一拍才更新），拿它算，算出来要么是 0 要么离谱。改成「`scrollTo` 到目标位置，读回浏览器实际给的 `scrollTop`，差多少补多少」，循环最多四轮，自己就能收敛。

### 16.4 三个必须设的边界

1. **折叠事件要等下一帧。** `fold` / `unfold` 事件是在 CM 还没排完版时发出的，用 `requestAnimationFrame` 挪到下一帧再对位，量出来才是真的。多次折叠（比如全部折叠）会被这一帧合并成一次。
2. **补超过一屏就放弃。** 「全部折叠」这种会把内容压成几行，硬撑就需要几屏的留白，屏幕上一片空。判断 `tailExtra + short > clientH` 就直接退回基础留白，让浏览器照常收滚动条——这时候跳动是合理的。
3. **手改内容就把加厚的部分收回去。** 折叠时加厚的留白在用户接下来的编辑里已经没有意义，清空编辑器后下面还留着能滚的空白更奇怪。所以在 `change` 里把 `tailExtra` 归零。

### 16.5 顺带解决的事

留白让「滚到底」变成了一个正常状态：光标停在最后一行时，下面的空白就是它该有的呼吸空间，和 VS Code 一致；在空白处点一下，光标落在最后一行末尾（CodeMirror 的坐标映射本来就会夹到末行），不会出现点了没反应的感觉。`Ctrl+End` 仍然跳到真正的最后一行（`goDocEnd`），而不是跳到空白底部。

留一行还顺带弱化了 16.1 那个原始问题：滚到最深时视口里只剩最后一行，**根本没有折叠箭头可点**，所以「滚到底再折叠导致视野跳」这个场景自然消失了，`tailExtra` 那套对位逻辑只在视口中段折叠时才派上用场。

### 验证

1. 写 100 行以上、末尾有一个带花括号的函数，滚到代码末尾，点那个函数的折叠箭头：**剩下的代码一动不动**，只是下面空白变多
2. 再点 `⋯` 展开：画面同样不动，代码原样回来
3. 反复「折叠 → 展开」五次，留白每次都回到同一个高度（不会越折越大）
4. 滚到最深（视口里只剩空白、代码已经全在顶上）再折叠：允许跳动——这是刻意保留的边界
5. `Ctrl+Alt+[` 全部折叠：不会出现整屏空白，代码正常收起到顶部
6. 清空编辑器：底部不会残留一段莫名能滚的空白
7. 拖动控制台分隔条改变编辑器高度，留白按「新高度 − 一行」重算；把字号从 12 调到 48，滚到最深时顶部都正好停在最后一行（不多不少，和 VS Code 的「滚动到末行之外」一样）
8. 浅色主题下空白就是编辑器底色，没有多余边框
9. 折叠开关关掉后，顶部留白逻辑不受影响，折叠不再触发对位
10. 内容不满一屏（比如三行代码）：底部没有凭空多出来的可滚空白

### 本章 checkpoint

- 知道折叠跳动的根因是 `scrollTop` 被夹到新的最大值，不是折叠本身
- 知道 CM5 的滚动高度 = `doc.height + paddingVert`，改 `.CodeMirror-lines` 的 `padding-bottom` 就能造出可滚动空白
- 知道改完留白必须 `refresh()`，否则 CM 还按缓存的滚动高度卡
- 知道折叠那一刻 CM 的高度缓存是旧的，只能用「滚动到目标位置 → 读回实际值 → 按差值补」的方式收敛
- 知道要「先退回基础留白再补」，否则来回折叠会让留白越涨越大
- 知道要设上限（补超过一屏就放弃）和编辑时归零，避免整屏空白
- 知道留白该按「视口高 − 一行」算，不能用百分比：百分比跟不上字号带来的行高变化
- 知道公式只能估个准头，末行位置得用 `charCoords` + `scrollHeight` 实测校正（CM 记的总高和实际排版高度会差出一行）
- 知道折行的前几行会污染 `heightAtLine` 量出来的行高，要和 `defaultTextHeight()` 比一下

---

## 第 17 章 · 函数大纲：用语法树做目录

### 17.1 找函数只能靠滚

代码一过两百行，找 `bark` 得先在编辑器里试搜索、或者滚着看——而「这文件里有哪些函数」这件事，代码里其实写得明明白白。这一章就把它列出来：工具栏一个按钮，点开是当前文件全部函数、类和方法，带层级、参数、行号，敲名字或按方向键就能跳过去。

先说清楚不做什么：不做代码缩略图（minimap）。CM5 没有现成的 minimap，自己画要同时对齐折叠、字号、末尾留白三套高度，维护成本远超它能提供的信息——这个工具的文件通常一屏就看掉大半，缩略图帮不上忙。同样，滚动条上的函数刻度也先不做，属于同一份数据的第二个视图，等真有人需要再说。

### 17.2 名字只能从语法树里拿

正则扫 `function ` 既会把字符串、注释里的算进去，又会漏掉箭头函数和对象方法。第 9 章已经把 acorn 放进来了，这里直接复用，只是这次要的是**位置**，所以要打开 `locations`：

```js
var ast = acorn.parse(code, { ecmaVersion: "latest", locations: true });
```

然后递归遍历，只有三类节点算「一条」：

- `FunctionDeclaration` / `FunctionExpression` / `ArrowFunctionExpression`：函数
- `ClassDeclaration` / `ClassExpression`：类
- 类里的 `MethodDefinition`、对象字面量里的 `Property`：方法（它们的 `value` 本身也是函数节点）

难点是**匿名函数没有名字**，名字藏在父节点里。所以遍历时带一个「这个节点是被赋给谁的」参数：

```js
function nameFromParent(parent, key) {
  if (parent.type === "VariableDeclarator" && key === "init") return parent.id.name;           // const f = () => {}
  if (parent.type === "Property" && key === "value") return keyName(parent);                  // { f() {} }
  if (parent.type === "MethodDefinition" && key === "value") return keyName(parent);           // class A { f() {} }
  if (parent.type === "AssignmentExpression" && key === "right") return flatName(parent.left); // api.get = function () {}
}
```

`setTimeout(function () { … })` 这种真匿名的，名字是空的，**不列**——列出来一屏全是 `function()`，反而更难找；但遍历不跳过它，里面的具名函数照样收得进去。

层级用「进了函数就 +1」算，渲染成左内边距，和代码里的嵌套对齐。参数只取形状（`(a, b = …)`），不展开默认值——大纲要的是认出是谁，不是完整签名。

### 17.3 是浮层，不是弹窗

设置是模态弹窗（遮罩 + 居中），大纲不能这样：它要和写代码同时发生，弹窗一挡就没法对照。所以做成挂在按钮下面的绝对定位浮层，`.outline-wrap` 当定位上下文，`top: calc(100% + 8px); right: 0`。

窄屏（≤560px）时按钮已经贴到右边缘，右对齐会顶出屏幕，换一套：`position: fixed`、左右各 8px 贴满，`top` 用 JS 按按钮的 `rect.bottom + 8` 算。

还有一处必须写对：列表要能自己滚，又不能把面板撑到控制台上。

```css
.outline-panel { display: flex; flex-direction: column; max-height: calc(100vh - 120px); }
.outline-list  { flex: 0 1 auto; min-height: 0; max-height: calc(100vh - 240px); overflow-y: auto; }
```

`min-height: 0` 是关键：flex 子项默认最小高度按内容算，不给 0 的话列表永远不会压下去、也不会出滚动条。

### 17.4 四个交互决定

1. **打开就选中光标所在的函数。** 用户点大纲，多半是「我在这段代码里」。所以不选第一条，而是选「起始行不晚于光标行」里最靠后的那个——最内层那个，和折叠判断「当前块」是同一套逻辑。
2. **选中项滚到列表中间，键盘移动只滚必要的距离。** 两者都自己算 `list.scrollTop`，不用 `scrollIntoView`：那个会把整个页面一起滚，浮层里用它会出现「点一下大纲，页面跳了」的怪现象。
3. **用 `mousedown` 关面板，不用 `click`。** 监听挂 `window` 捕获阶段，目标不在面板/按钮里就收起。用 mousedown 的好处是「收起」和「那一下落到编辑器上」是同一次操作，用户想接着写不会白点一下。
4. **内容一变就收起。** 行号是解析那一刻的，用户一改代码就过期。与其留一个说着旧数字的列表，不如收起来。

搜索框打开即聚焦并全选，直接打字就是筛选（不分大小写、按包含匹配）；`↑↓` 移动（到两端绕圈）、`Enter` 跳、`Esc` 收起并把焦点还给编辑器。

### 17.5 跳转的两个细节

```js
// 1. 目标行被折叠藏起来了，先展开——不然光标落在看不见的地方
for (i = 0; i < marks.length; i++) {
  if (marks[i].__isFold && range.from.line <= line && line <= range.to.line) marks[i].clear();
}
editor.refresh();   // 展开后高度变了，得重排再量位置

// 2. 别贴顶：把目标行放到视口上三分之一
close(false);
editor.setCursor({ line: line, ch: 0 });
var info = editor.getScrollInfo();
editor.scrollTo(null, Math.max(0, editor.heightAtLine(line, "local") - info.clientHeight * 0.3));
editor.focus();
```

留三成视口是有讲究的：跳到函数开头，人马上要往下读，上方不留白显得挤，贴顶又不知道「上面还有什么」。

### 17.6 快捷键为什么不是 Ctrl+Shift+O

VS Code 用的是 `Ctrl+Shift+O`，但浏览器里这个组合被 Chrome 抢去开书签管理器了，页面拦不住——按下去会跳走，比没有快捷键更糟。所以用 `Alt+O`：浏览器没占，输入法也不会把它当字符。监听照 15.8 节的教训挂在 `window` 捕获阶段，`preventDefault + stopPropagation` 之后再动手。

### 17.7 顺手修掉的折叠 bug

做这个功能时发现：光标停在 `class Dog {` 的**行首**按 `Ctrl+Shift+[` 折不动，必须挪到 `{` 后面。原因是 15.9 那套「找光标所在的块」按字符位置判包含：

```js
// 之前：range.from 是 { 之后的位置，光标在行首时 from > cur，块被排除
return cmpPos(r.from, p) <= 0 && cmpPos(p, r.to) <= 0;
```

改成按行判：

```js
return r.from.line <= p.line && p.line <= r.to.line;
```

一行之内不管光标停在哪都算在这一块里，和「点行号就能折」的直觉一致。

### 验证

1. 一段含 `function f`、嵌套函数、`const g = () => {}`、对象方法、类方法的代码，点按钮：条目按行号顺序出现，嵌套的有缩进，行号与代码一致
2. 光标放进某个 `if` 里再点开：默认选中包住它的那个函数
3. 输入 `bar`：只剩匹配项；清空恢复全部；输入一个不存在的名字：显示「没有匹配的函数」
4. `↑↓` 循环移动，列表跟着滚但整页不跳（`document.documentElement.scrollTop` 不变）
5. `Enter`：面板收起、光标落在函数第一行、函数位于视口上部约三分之一、焦点在编辑器
6. 先折叠一个类，再跳到类里的方法：折叠自动展开，光标看得见
7. 改一个字符：面板自动收起
8. 点面板外面：收起，且那一下落到编辑器里（光标跟着过去）
9. 空代码或只有语句：显示「这段代码里没有函数」；代码有语法错误：顶部出现一行提示，同时仍列出能认出的函数
10. 深浅主题各看一遍；窄屏（<560px）下面板贴满左右两边、从按钮下方展开
11. `Alt+O` 能开关；`Esc` 关闭后焦点回到编辑器
12. 光标停在 `class X {` 行首按 `Ctrl+Shift+[`：能折

### 本章 checkpoint

- 知道匿名函数的名字要靠父节点推：`VariableDeclarator` / `Property` / `MethodDefinition` / `AssignmentExpression` 四种来源
- 知道真匿名回调不列、但不跳过（里面可能还有具名函数）
- 知道浮层用绝对定位、窄屏换 fixed，`top` 要按按钮的 `rect.bottom` 算
- 知道 flex 子项要 `min-height: 0` 才会滚动
- 知道浮层里滚动要用 `list.scrollTop`，别用 `scrollIntoView`（它会滚整页）
- 知道用 `mousedown` 关浮层比 `click` 手感好（那一下还能落到目标上）
- 知道 `Ctrl+Shift+O` 被浏览器占着，`Alt+O` 才拦得住
- 知道范围判断按行比按字符更符合直觉

---

## 附录 A · 自测清单

不提供答案，自己在项目里验证。全过说明真的读懂了。

**环境与运行**
1. 直接双击 `index.html` 和通过 `http://127.0.0.1:8765` 打开，行为有差别吗？差别在哪？
2. 写 `while(true){}` 点运行，页面会卡死吗？为什么不会/会？
3. iframe 同时加 `allow-scripts` 和 `allow-same-origin` 会发生什么？

**编辑器**
4. 改字号后不调 `refresh()`，会出现什么现象？
5. `completeSingle: true` 时，输入 `f` 会发生什么？

**输出**
6. `console.log([3, 4])` 和 `console.log("3, 4")` 的输出，屏幕上看起来一样吗？代码里怎么区分？
7. `console.log(new Map([[1,2]]))` 输出什么？为什么不做成 `{1: 2}`？

**持久化**
8. 把编辑器内容全删后刷新，看到的是空白还是默认文案？为什么？
9. 页面在后台标签里打开，切回来时编辑器有焦点吗？

**补全**
10. 输入 `29` 时会弹补全吗？输入 `1.` 呢？
11. `const person` 敲到 `pers` 时，候选里有 `person` 吗？
12. 在 `// 注释` 里敲字母会弹候选吗？
13. `date.` 能出多少候选？其中 `setFullYear` 在吗？`Date.now` 在吗？

**性能**
14. 一次干净刷新（未命中缓存）除了 `index.html` 还有几个请求？
15. 第二次刷新这些请求还会走网络吗？看响应头的哪个字段能确认？
16. 把 Prettier 改成动态 `import()` 后，请求数变成多少？代价是什么？

**大纲**
17. 写一个 `setTimeout(function () { function inner() {} }, 0)`：大纲里有几条？哪条没出现，为什么？
18. 打开大纲后改一个字符，面板会怎样？为什么不做成自动更新行号？
19. `Ctrl+Shift+O` 和 `Alt+O`，哪个能拦得住？差别在哪？

---

## 附录 B · 踩坑索引

按「现象」查，方便以后遇到时对上号。

| 现象 | 原因 | 在哪一章 |
| --- | --- | --- |
| 页面被用户代码卡死 | 代码和页面同环境 | 1 → 2 |
| `</script>` 让脚本提前结束 | 模板字符串里的 HTML 标签 | 2 |
| 长代码光标位置错乱 | 字号/尺寸变化后没 `refresh()` | 3 |
| 输出 `3,4` 而不是 `[3, 4]` | `args.join(' ')` 的 `String()` 转换 | 4 |
| `Map` 显示成 `{}` | 强行展开非普通对象 | 4 |
| 清空后刷新又变回默认代码 | 用 `\|\|` 而不是 `??` | 5 |
| 后台标签打开时没有焦点 | 浏览器忽略后台 `focus()` | 5 |
| 点面板内部也把弹窗关了 | 没判断 `e.target === mask` | 6 |
| 回车误清空代码 | 默认焦点给了「确定」 | 6 |
| 编辑器浅色、控制台深色 | 两套主题机制没同步 | 7 |
| 敲 `;` `:` `,` 弹补全 | `inputRead` 无条件触发 | 8 |
| `age: 29` 敲 `2` 弹全量候选 | 触发正则含数字 | 8 |
| `obj.` 不弹成员 | `.` 不在触发集合 | 8 |
| 声明到一半提示自己 | 没排除 `name === prefix` | 8 |
| 注释里的假声明进了候选 | 正则没有语法概念 | 9 |
| 每次按键都卡一下 | 补全时重复解析全文 | 9 |
| `date.` 没有候选 | 只收集了源码里的类 | 10 |
| `obj.` 冒出一堆 `toString` | 查成员时先查了原型 | 10 |
| 点格式化按钮卡在「格式化中…」 | `finally` 里没恢复状态 | 12 |
| 格式化后视图跳回第一行 | `setValue` 重置滚动与光标 | 11 |
| 滚动条怎么改都没反应 | 选择器写在了 `.CodeMirror-scroll` | 13 |
| 导出的 `.js` 双击被拦 | 文件带 `Zone.Identifier` + `.js` 关联 WSH | 13 |
| 点了保存后页面毫无反应 | picker 没有下载提示，等待期完全静默 | 13 |
| 拖动改高度时越拖越受限 | 拿元素当前的 `top` 算上限，它自己也在变 | 13 |
| 拖动后编辑器光标错位 | 容器尺寸变了没调 `refresh()` | 13 |
| 光标停在 `class X {` 行首折不动 | 范围判断按字符，而 `{` 在行尾 | 15 / 17 |
| 局部折叠快捷键完全没反应 | CM5 用 `event.key` 拼键名，Shift 下 `[` 变成 `{`；监听也不该挂 wrapper | 15 |
| 折叠后视野整屏往下掉 | `scrollTop` 被夹到新的最大值 | 16 |
| 留白越折越大 | 补留白前没退回基础值 | 16 |
| `Ctrl+Shift+O` 按下去打开书签管理器 | 浏览器保留组合键，页面拦不住 | 17 |
| 点开大纲整页一起滚 | 浮层里用了 `scrollIntoView` | 17 |
| 大纲列表撑破面板、不出滚动条 | flex 子项缺 `min-height: 0` | 17 |
| 大纲行号对不上代码 | 解析后改了内容没收起面板 | 17 |

---

## 附录 C · 术语

| 术语 | 一句话解释 |
| --- | --- |
| ESTree | 一套 AST 节点命名的行业规范，ESLint、Prettier 都用它 |
| UMD | 同时支持浏览器全局、CommonJS、AMD 的打包格式，`window.xxx` 就来自它 |
| srcdoc | iframe 的一个属性，值是一整段 HTML 字符串，直接在 iframe 里渲染 |
| `changeGeneration()` | CodeMirror 的内容版本号，每次编辑 +1，常用来做缓存键 |
| 缓存键（cache key） | 判断「能不能复用上次结果」的依据，这里用版本号 + 解析器是否就绪 |
| MOTW | Mark-of-the-Web，Windows 给下载文件打的「来源标记」，就是 `Zone.Identifier` |

