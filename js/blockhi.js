// blockhi.js —— 悬停时高亮鼠标所在的那一对花括号代码块
// 语法树来自项目里已有的 acorn，不引额外依赖；写一半的代码用 acorn-loose 兜底
(function () {
  "use strict";

  var JR = (window.JR = window.JR || {});

  // 这些节点的范围本身就是一对花括号
  var BLOCK_TYPES = {
    BlockStatement: true,   // 函数体、if/for/while 的花括号体、单独的一段 {}
    ObjectExpression: true, // 对象字面量
    ClassBody: true
  };

  // 这些节点自己有「头」（if (...) / for (...) / function name(...)），
  // 悬停到头部时应该亮它的那个块，而不是外面包着它的块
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

  // switch 的 { 在 (discriminant) 后面，位置得自己找
  var SWITCH_TYPES = { SwitchStatement: true };

  // 超过这个行数只淡染一点，免得一个几百行的函数把整屏涂满
  var LONG_BLOCK_LINES = 80;

  JR.initBlockHighlight = function (editor) {
    if (!editor) return;
    // 触摸屏没有 hover，装了也只会误触
    if (window.matchMedia && window.matchMedia("(hover: none)").matches) return;
    if (!window.acorn) return;

    var wrapper = editor.getWrapperElement();
    var astCache = { gen: -1, ast: null };
    var marks = [];
    var lineClasses = [];
    var currentKey = "";
    var rafId = 0;
    var pending = null;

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

    // 在 [start, end) 里找第一对花括号的位置，找不到返回 -1
    function braceAt(start, end, forward) {
      var step = forward ? 1 : -1;
      var i = forward ? start : end - 1;
      for (; forward ? i < end : i >= start; i += step) {
        var ch = editor.getRange(editor.posFromIndex(i), editor.posFromIndex(i + 1));
        if (ch === "{" || ch === "}") return i;
        // 只往前看一小段，避免为了找括号把整块都扫一遍
        if (Math.abs(i - (forward ? start : end - 1)) > 200) break;
      }
      return -1;
    }

    // 把一个节点整理成「染色范围 + 该加重的两个花括号」
    function toCandidate(node) {
      if (!node || node.start == null || node.end == null) return null;
      var body = node.body;
      var hasHeader = HEADER_TYPES[node.type] === true;

      if (hasHeader) {
        // 头部 + 花括号体：从 if / for / function 本身开始染色，块的范围才是完整的
        if (!body || body.type !== "BlockStatement") return null;
        return { start: node.start, end: body.end, braceStart: body.start, braceEnd: body.end - 1 };
      }
      if (SWITCH_TYPES[node.type] === true) {
        var open = braceAt(node.start, node.end, true);
        return { start: node.start, end: node.end, braceStart: open, braceEnd: node.end - 1 };
      }
      if (BLOCK_TYPES[node.type] === true) {
        return { start: node.start, end: node.end, braceStart: node.start, braceEnd: node.end - 1 };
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

        var cand = toCandidate(node);
        if (cand && (!best || cand.end - cand.start < best.end - best.start)) best = cand;
      }
      return best;
    }

    function clearMarks() {
      for (var i = 0; i < marks.length; i++) marks[i].clear();
      marks = [];
      for (var j = 0; j < lineClasses.length; j++) {
        editor.removeLineClass(lineClasses[j].line, "background", lineClasses[j].cls);
      }
      lineClasses = [];
      currentKey = "";
    }

    function applyBlock(cand) {
      var key = cand.start + ":" + cand.end;
      if (key === currentKey) return;
      clearMarks();
      currentKey = key;

      var from = editor.posFromIndex(cand.start);
      var to = editor.posFromIndex(cand.end);

      // 大块只给很淡的一层底，小块才明显染色。
      // 整行铺底（而不是只盖住文字），块的开头和结尾才看得出是一条横带
      var isLong = to.line - from.line > LONG_BLOCK_LINES;
      var cls = isLong ? "jr-block-line-long" : "jr-block-line";
      for (var line = from.line; line <= to.line; line++) {
        editor.addLineClass(line, "background", cls);
        lineClasses.push({ line: line, cls: cls });
      }

      // 首尾两个花括号单独加重，一眼能对上是哪一对
      if (cand.braceStart >= 0 && cand.braceEnd > cand.braceStart) {
        var bs = editor.posFromIndex(cand.braceStart);
        var be = editor.posFromIndex(cand.braceEnd);
        if (editor.getRange(bs, editor.posFromIndex(cand.braceStart + 1)) === "{") {
          marks.push(editor.markText(bs, editor.posFromIndex(cand.braceStart + 1), { className: "jr-block-brace" }));
          marks.push(editor.markText(be, editor.posFromIndex(cand.braceEnd + 1), { className: "jr-block-brace" }));
        }
      }
    }

    function handleMove() {
      rafId = 0;
      var point = pending;
      if (!point) return;

      var pos = editor.coordsChar(point);
      var lineText = editor.getLine(pos.line);
      if (typeof lineText !== "string") {
        clearMarks();
        return;
      }
      // 停在行尾空白处也算这一行，把列收到最后一个字符上，
      // 否则鼠标稍微偏右高亮就没了，反而像抖动
      if (lineText.length > 0 && pos.ch >= lineText.length) {
        pos.ch = lineText.length - 1;
      }

      var cand = findBlock(getAst(), editor.indexFromPos(pos));
      if (cand) applyBlock(cand);
      else clearMarks();
    }

    wrapper.addEventListener("mousemove", function (e) {
      // 行号 / 折叠箭头那一列不算正文，别把整块染起来，
      // 否则点折叠按钮时背景闪一下很碍眼
      if (e.target && e.target.closest && e.target.closest(".CodeMirror-gutters")) {
        pending = null;
        clearMarks();
        return;
      }
      pending = { left: e.pageX, top: e.pageY };
      if (rafId) return;
      rafId = window.requestAnimationFrame(handleMove);
    });

    wrapper.addEventListener("mouseleave", clearMarks);

    // 这些动作之后原来的位置已经没意义了，先清掉，避免色块挂在错的地方
    editor.on("scroll", clearMarks);
    editor.on("mousedown", clearMarks);
    editor.on("change", clearMarks);
    editor.on("blur", clearMarks);
    window.addEventListener("blur", clearMarks);
    editor.on("cursorActivity", function () {
      if (editor.somethingSelected()) clearMarks();
    });
  };
})();
