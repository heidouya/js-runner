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
      rafId = 0;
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
      guide.style.top = Math.round(cTop.top - box.top) + "px";
      guide.style.height = Math.round(height) + "px";
      // 站在文字区域的左沿外侧一点，正好落在行号与代码之间，不压住字符
      guide.style.left = Math.round(cLeft.left - box.left) - 3 + "px";
      guide.style.display = "";
    }

    function schedulePlace() {
      if (rafId) return;
      rafId = window.requestAnimationFrame(place);
    }

    function update() {
      var pos = editor.getCursor();
      var next = findBlock(getAst(), editor.indexFromPos(pos));
      var changed = (!next && cand) || (next && (!cand || next.start !== cand.start || next.end !== cand.end));
      cand = next;
      if (changed) {
        place();
      } else if (next) {
        // 同一个块，只是滚动或重排了，位置要重新算
        schedulePlace();
      }
    }

    editor.on("cursorActivity", update);
    editor.on("change", update);
    // 滚动和重排都要重算位置：scroll 事件来得早，CM 自己的测量可能还没刷新，
    // viewportChange 是它重新算完之后才发的，两个一起监听，合并到同一帧
    editor.on("scroll", schedulePlace);
    editor.on("viewportChange", schedulePlace);
    editor.on("refresh", schedulePlace);
    window.addEventListener("resize", schedulePlace);

    update();
  };
})();
