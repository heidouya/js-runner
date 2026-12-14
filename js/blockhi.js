// blockhi.js —— 光标所在的那一对花括号代码块，在左侧用一条绿线标出范围
// 语法树来自项目里已有的 acorn，不引额外依赖；写一半的代码用 acorn-loose 兜底
//
// 为什么不是悬停高亮：跟着鼠标跑的高亮会一直闪，写代码时很吵。
// 改成跟着光标走——点一下、或者用方向键移进去，线才出现，鼠标怎么晃都不动。
(function () {
  "use strict";

  var JR = (window.JR = window.JR || {});

  // 这些节点的范围本身就是一对花括号
  var BLOCK_TYPES = {
    BlockStatement: true,   // 函数体、if/for/while 的花括号体、单独的一段 {}
    ObjectExpression: true, // 对象字面量
    ClassBody: true,
    SwitchStatement: true   // switch 的 {} 里是 cases 数组，只能整节点算
  };

  // 这些节点自己有「头」（if (...) / for (...) / function name(...)），
  // 光标落在头部时应该标它那个块，而不是外面包着它的块
  var HEADER_TYPES = {
    IfStatement: true,
    ForStatement: true,
    ForInStatement: true,
    ForOfStatement: true,
    WhileStatement: true,
    DoWhileStatement: true,
    FunctionDeclaration: true,
    FunctionExpression: true,
    ArrowFunctionExpression: true
  };

  JR.initBlockHighlight = function (editor) {
    if (!editor) return;
    if (!window.acorn) return;

    var wrapper = editor.getWrapperElement();
    var sizer = wrapper.querySelector(".CodeMirror-sizer");
    if (!sizer) return;

    var astCache = { gen: -1, ast: null };
    var cand = null;     // 当前标出的块
    var guide = document.createElement("div");
    guide.className = "jr-guide";
    guide.style.display = "none";
    sizer.appendChild(guide);

    var rafId = 0;
    var idleTimer = 0;
    var fastFrames = 0;
    var lastTop = -1;
    var lastHeight = -1;
    var lastLeft = -1;

    function parseAst(code) {
      try {
        return window.acorn.parse(code, { ecmaVersion: "latest" });
      } catch (e) {
        // 边写边解析，语法不完整是常态，用 loose 拿尽力而为的树
        try {
          return window.acorn.loose.parse(code, { ecmaVersion: "latest" });
        } catch (e2) {
          return null;
        }
      }
    }

    // 内容没变就复用上一次的语法树，改一个字才重新解析
    function getAst() {
      var gen = editor.changeGeneration();
      if (astCache.gen === gen) return astCache.ast;
      var ast = parseAst(editor.getValue());
      astCache.gen = gen;
      astCache.ast = ast;
      return ast;
    }

    // 把一个节点整理成「要画线的范围」；更小的范围优先
    function toCandidate(node) {
      if (!node || node.start == null || node.end == null) return null;

      if (HEADER_TYPES[node.type] === true) {
        // 注意：IfStatement 的分支挂在 consequent 上，没有 body 属性，
        // 按 body 取会直接漏掉所有 if 块（只剩下外面那层）
        var body = node.type === "IfStatement" ? node.consequent : node.body;
        if (!body || body.start == null) return null;
        return { start: node.start, end: body.end };
      }
      if (BLOCK_TYPES[node.type] === true) {
        return { start: node.start, end: node.end };
      }
      return null;
    }

    // 找包含 pos 的最小块：只往包含 pos 的子树里走，无关分支直接跳过
    function findBlock(ast, pos) {
      if (!ast) return null;
      var best = null;
      var stack = [ast];
      while (stack.length) {
        var node = stack.pop();
        if (!node || typeof node.type !== "string") continue;
        if (node.start == null || node.end == null) continue;
        if (pos < node.start || pos > node.end) continue;

        for (var key in node) {
          if (key === "start" || key === "end" || key === "loc" || key === "range") continue;
          var val = node[key];
          if (!val || typeof val !== "object") continue;
          if (Array.isArray(val)) {
            for (var i = 0; i < val.length; i++) {
              if (val[i] && typeof val[i].type === "string") stack.push(val[i]);
            }
          } else if (typeof val.type === "string") {
            stack.push(val);
          }
        }

        var cur = toCandidate(node);
        if (cur && (!best || cur.end - cur.start < best.end - best.start)) best = cur;
      }
      return best;
    }

    // 竖线单独占一个绝对定位的 div，位置跟着排版算出来：
    // 不插入字符、不改换行，所以和光标、选区、自动补全都不会打架
    function place() {
      if (!cand) {
        guide.style.display = "none";
        return;
      }
      var fromLine = editor.posFromIndex(cand.start).line;
      var fromPos = editor.posFromIndex(cand.start);
      var endPos = editor.posFromIndex(cand.end);

      var cTop, cBot, cLeft;
      try {
        // 起止都取「字符位置」而不是「行首」：一行里有换行显示时，
        // 取行首会把竖线画在上一屏，取字符位置才对得上块的真正上下沿
        cTop = editor.charCoords(fromPos, "window");
        cBot = editor.charCoords(endPos, "window");
        cLeft = editor.charCoords({ line: fromLine, ch: 0 }, "window");
      } catch (e) {
        guide.style.display = "none";
        return;
      }

      var box = sizer.getBoundingClientRect();
      var height = cBot.bottom - cTop.top;
      if (!(height > 0)) {
        guide.style.display = "none";
        return;
      }

      var top = Math.round(cTop.top - box.top);
      var h = Math.round(height);
      // 站在文字区域的左沿外侧一点，正好落在行号与代码之间，不压住字符
      var left = Math.round(cLeft.left - box.left) - 3;


      // 对位很频繁，没变化就不碰样式，避免无谓的样式重算
      if (top !== lastTop || h !== lastHeight || left !== lastLeft) {
        guide.style.top = top + "px";
        guide.style.height = h + "px";
        guide.style.left = left + "px";
        lastTop = top;
        lastHeight = h;
        lastLeft = left;
      }
      if (guide.style.display === "none") guide.style.display = "";
    }

    // 折叠、展开、换字体、窗口缩放都会改变块的像素高度，而且这些变化没法都靠事件
    // 卡准时机：折叠后 CodeMirror 的行高缓存是过一拍才更新的，事件里量到的是旧值。
    // 所以「有块可标」时就连续对几帧位，闲着的时候降成 250ms 检查一次，
    // 既保证折起来、展开后立刻贴合，又不会一直空转占 CPU。
    function tick() {
      rafId = 0;
      if (!cand) return;
      place();
      if (fastFrames > 0) {
        fastFrames--;
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      startIdle();
    }

    function startIdle() {
      if (idleTimer) return;
      idleTimer = window.setTimeout(onIdle, 250);
    }

    function onIdle() {
      idleTimer = 0;
      if (!cand) return;
      place();
      // 降频期间来了动静（额度又被顶上去了），立刻切回逐帧
      if (fastFrames > 0) {
        if (!rafId) rafId = window.requestAnimationFrame(tick);
        return;
      }
      startIdle();
    }

    // 有动静就把对位提速到逐帧。
    // 注意：不能因为「已经有一个降频定时器在等」就直接 return——那样提速请求会被吞掉，
    // 表现就是折叠/展开后竖线慢半拍才动。降频定时器必须先撤掉。
    // withPlace：滚动这种每帧都来的事件不用额外同步量一次，交给下一帧；
    //            折叠、刷新、改字号这种一次性事件先把当前偏差当场修掉。
    function boost(withPlace) {
      if (!cand) return;
      fastFrames = 20;
      if (idleTimer) {
        window.clearTimeout(idleTimer);
        idleTimer = 0;
      }
      if (withPlace) place();
      if (!rafId) rafId = window.requestAnimationFrame(tick);
    }

    function update() {
      var pos = editor.getCursor();
      cand = findBlock(getAst(), editor.indexFromPos(pos));
      if (!cand) {
        guide.style.display = "none";
        fastFrames = 0;
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (idleTimer) {
          window.clearTimeout(idleTimer);
          idleTimer = 0;
        }
        return;
      }
      // 换了块：位置缓存作废，先立刻画一次，免得等下一帧才出现
      lastTop = lastHeight = lastLeft = -1;
      boost(true);
    }

    function nudge() {
      boost(false);
    }

    // 光标换位置、内容改变时重新找块；位置微调交给逐帧对位
    editor.on("cursorActivity", update);
    editor.on("change", update);
    editor.on("scroll", nudge);
    editor.on("viewportChange", nudge);
    editor.on("refresh", function () { boost(true); });
    editor.on("fold", function () { boost(true); });
    editor.on("unfold", function () { boost(true); });
    window.addEventListener("resize", nudge);

    update();
  };
})();
