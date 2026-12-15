// outline.js —— 函数大纲：把代码里的函数列成一列，敲名字或按方向键跳过去
(function () {
  "use strict";

  var JR = (window.JR = window.JR || {});

  // 解析只拿来读结构，不执行任何东西：先用严格模式，语法有错时用 acorn-loose 尽量列出能认出的部分
  var PARSE_OPTIONS = {
    ecmaVersion: "latest",
    locations: true,
    allowHashBang: true,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowSuperOutsideMethod: true
  };

  // 这些字段要么是元信息要么会指回父节点，遍历时跳过
  var SKIP_KEYS = { type: 1, loc: 1, start: 1, end: 1, range: 1, raw: 1, regex: 1, parent: 1 };

  function flatName(node) {
    if (!node) return "";
    if (node.type === "Identifier") return node.name;
    if (node.type === "MemberExpression") {
      var obj = flatName(node.object);
      var prop = node.computed ? "" : node.property && node.property.type === "Identifier" ? node.property.name : "";
      return obj && prop ? obj + "." + prop : "";
    }
    return "";
  }

  function keyName(node) {
    if (!node || node.computed) return "";
    if (node.key.type === "Identifier") return node.key.name;
    if (node.key.type === "Literal") return String(node.key.value);
    return "";
  }

  // 匿名函数的名字只能从「它被赋给了谁」里拿：变量、对象属性、类方法、赋值左边
  function nameFromParent(parent, key) {
    if (!parent) return "";
    if (parent.type === "VariableDeclarator" && key === "init") {
      return parent.id && parent.id.name ? parent.id.name : "";
    }
    if (parent.type === "Property" && key === "value") return keyName(parent);
    if (parent.type === "MethodDefinition" && key === "value") return keyName(parent);
    if (parent.type === "AssignmentExpression" && key === "right") return flatName(parent.left);
    return "";
  }

  function paramsText(params) {
    if (!params || !params.length) return "()";
    var parts = [];
    for (var i = 0; i < params.length; i++) {
      var p = params[i];
      if (p.type === "Identifier") parts.push(p.name);
      else if (p.type === "AssignmentPattern") parts.push(flatName(p.left) + " = …");
      else if (p.type === "RestElement") parts.push("…" + flatName(p.argument));
      else if (p.type === "ObjectPattern") parts.push("{…}");
      else if (p.type === "ArrayPattern") parts.push("[…]");
      else parts.push("…");
    }
    return "(" + parts.join(", ") + ")";
  }

  function collect(code) {
    var result = { items: [], loose: false, failed: false };
    var acorn = window.acorn;
    if (!acorn || !acorn.loose) {
      result.failed = true;
      return result;
    }
    var ast = null;
    try {
      ast = acorn.parse(code, PARSE_OPTIONS);
    } catch (e) {
      result.loose = true;
      try {
        ast = acorn.loose.parse(code, PARSE_OPTIONS);
      } catch (e2) {
        result.failed = true;
        return result;
      }
    }

    var walk = function (node, depth, inheritedName) {
      if (!node || typeof node.type !== "string") return;
      var innerDepth = depth;
      if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
        var fnName = node.id && node.id.name ? node.id.name : inheritedName;
        // 匿名回调不单独列（列出来一屏全是 function()），但继续往里找具名的
        if (fnName) {
          result.items.push({
            name: fnName,
            params: paramsText(node.params),
            line: node.loc.start.line,
            depth: depth,
            kind: node.type === "ArrowFunctionExpression" ? "arrow" : "function"
          });
          innerDepth = depth + 1;
        }
      } else if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
        var clsName = node.id && node.id.name ? node.id.name : inheritedName;
        if (clsName) {
          result.items.push({
            name: clsName,
            params: "",
            line: node.loc.start.line,
            depth: depth,
            kind: "class"
          });
          innerDepth = depth + 1;
        }
      }

      for (var k in node) {
        if (SKIP_KEYS[k]) continue;
        var value = node[k];
        if (!value || typeof value !== "object") continue;
        if (Array.isArray(value)) {
          for (var i = 0; i < value.length; i++) walk(value[i], innerDepth, "");
        } else if (typeof value.type === "string") {
          walk(value, innerDepth, nameFromParent(node, k));
        }
      }
    };

    walk(ast, 0, "");
    result.items.sort(function (a, b) {
      return a.line - b.line;
    });
    return result;
  }

  JR.initOutline = function () {
    var editor = JR.state.editor;
    if (!editor) return;

    var btn = document.getElementById("outlineBtn");
    var panel = document.getElementById("outlinePanel");
    var search = document.getElementById("outlineSearch");
    var list = document.getElementById("outlineList");
    var note = document.getElementById("outlineNote");
    if (!btn || !panel || !search || !list) return;

    var KIND_MARK = { function: "ƒ", arrow: "⇒", class: "C" };
    var state = { open: false, items: [], filtered: [], active: -1 };

    function emptyRow(text) {
      var li = document.createElement("li");
      li.className = "outline-empty";
      li.textContent = text;
      return li;
    }

    function buildRow(item, index) {
      var li = document.createElement("li");
      li.className = "outline-item" + (item.kind === "class" ? " is-class" : "");
      li.dataset.index = String(index);
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", "false");
      // 层级靠左内边距表示，和代码里的嵌套一致，一眼能看出谁在谁里面
      li.style.paddingLeft = 12 + item.depth * 12 + "px";

      var mark = document.createElement("span");
      mark.className = "outline-kind";
      mark.textContent = KIND_MARK[item.kind] || "ƒ";

      var name = document.createElement("span");
      name.className = "outline-name";
      name.textContent = item.name;

      var params = document.createElement("span");
      params.className = "outline-params";
      params.textContent = item.params;

      var lineNo = document.createElement("span");
      lineNo.className = "outline-line";
      lineNo.textContent = String(item.line);

      li.appendChild(mark);
      li.appendChild(name);
      li.appendChild(params);
      li.appendChild(lineNo);
      return li;
    }

    function render(query) {
      var q = String(query || "").trim().toLowerCase();
      state.filtered = [];
      for (var i = 0; i < state.items.length; i++) {
        if (!q || state.items[i].name.toLowerCase().indexOf(q) >= 0) state.filtered.push(state.items[i]);
      }

      list.innerHTML = "";
      if (state.failed) {
        list.appendChild(emptyRow("acorn 没加载上，暂时列不出函数"));
      } else if (!state.items.length) {
        list.appendChild(emptyRow("这段代码里没有函数"));
      } else if (!state.filtered.length) {
        list.appendChild(emptyRow("没有匹配的函数"));
      } else {
        for (var j = 0; j < state.filtered.length; j++) list.appendChild(buildRow(state.filtered[j], j));
      }
      state.active = -1;
    }

    function setActive(index, scrollMode) {
      var rows = list.querySelectorAll(".outline-item");
      for (var i = 0; i < rows.length; i++) {
        var on = i === index;
        rows[i].classList.toggle("is-active", on);
        rows[i].setAttribute("aria-selected", on ? "true" : "false");
      }
      state.active = index;
      var row = rows[index];
      if (!row) return;
      // 自己算 scrollTop，不用 scrollIntoView：那个会把整个页面也一起滚
      if (scrollMode === "center") {
        var box = list.getBoundingClientRect();
        var item = row.getBoundingClientRect();
        list.scrollTop += item.top - box.top - (box.height - item.height) / 2;
      } else if (scrollMode === "nearest") {
        var lb = list.getBoundingClientRect();
        var ib = row.getBoundingClientRect();
        if (ib.top < lb.top) list.scrollTop -= lb.top - ib.top + 4;
        else if (ib.bottom > lb.bottom) list.scrollTop += ib.bottom - lb.bottom + 4;
      }
    }

    // 光标落在哪个函数里：取「起始行不晚于光标行」里最靠后的那个，嵌套时就是最内层
    function currentIndex(curLine) {
      var best = -1;
      for (var i = 0; i < state.filtered.length; i++) {
        if (state.filtered[i].line <= curLine && (best < 0 || state.filtered[i].line > state.filtered[best].line)) {
          best = i;
        }
      }
      return best;
    }

    function placePanel() {
      // 窄屏时按钮很靠右，右对齐会顶出屏幕，改成贴满左右两边、从按钮下方展开
      if (window.innerWidth > 560) {
        panel.style.top = "";
        panel.style.left = "";
        panel.style.right = "";
        return;
      }
      var rect = btn.getBoundingClientRect();
      panel.style.top = Math.round(rect.bottom + 8) + "px";
      panel.style.left = "8px";
      panel.style.right = "8px";
    }

    function open() {
      var parsed = collect(editor.getValue());
      state.items = parsed.items;
      state.failed = parsed.failed;
      note.hidden = !parsed.loose;
      if (parsed.loose && !parsed.failed) {
        note.textContent = "代码有语法错误，下面是能认出来的部分，行号可能不准";
      } else if (parsed.loose && parsed.failed) {
        note.textContent = "代码有语法错误，暂时读不出函数";
      }

      search.value = "";
      render("");
      placePanel();
      panel.hidden = false;
      btn.classList.add("is-open");
      btn.setAttribute("aria-expanded", "true");
      state.open = true;

      // 打开就停在光标所在的函数上：用户多半是从这儿往下看
      var idx = currentIndex(editor.getCursor().line + 1);
      setActive(idx >= 0 ? idx : state.filtered.length ? 0 : -1, "center");
      search.focus();
      search.select();
    }

    function close(refocus) {
      if (!state.open) return;
      state.open = false;
      panel.hidden = true;
      btn.classList.remove("is-open");
      btn.setAttribute("aria-expanded", "false");
      if (refocus) editor.focus();
    }

    function jump(item) {
      if (!item) return;
      var line = item.line - 1;

      // 目标行要是被折叠藏起来了，先展开，否则跳过去光标落在看不见的地方
      var marks = editor.getAllMarks();
      var unfolded = false;
      for (var i = 0; i < marks.length; i++) {
        if (!marks[i].__isFold) continue;
        var range = marks[i].find();
        if (range.from.line <= line && line <= range.to.line) {
          marks[i].clear();
          unfolded = true;
        }
      }
      if (unfolded) editor.refresh();

      close(false);
      editor.setCursor({ line: line, ch: 0 });
      var info = editor.getScrollInfo();
      var top = editor.heightAtLine(line, "local");
      // 别贴顶，留出三成视口当上下文
      editor.scrollTo(null, Math.max(0, top - info.clientHeight * 0.3));
      editor.focus();
    }

    function move(step) {
      if (!state.filtered.length) return;
      var next = state.active + step;
      if (next < 0) next = state.filtered.length - 1;
      if (next >= state.filtered.length) next = 0;
      setActive(next, "nearest");
    }

    btn.onclick = function () {
      if (state.open) close(true);
      else open();
    };

    search.addEventListener("input", function () {
      render(search.value);
      if (state.filtered.length) setActive(0, "nearest");
    });

    search.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        move(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        move(-1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (state.active >= 0) jump(state.filtered[state.active]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      }
    });

    // 用 mousedown 而不是 click：点在面板外面时先关掉，再让那一下落到原本要点的东西上
    list.addEventListener("click", function (e) {
      var li = e.target.closest ? e.target.closest(".outline-item") : null;
      if (!li) return;
      var index = Number(li.dataset.index);
      if (!isNaN(index)) jump(state.filtered[index]);
    });

    list.addEventListener("mousemove", function (e) {
      var li = e.target.closest ? e.target.closest(".outline-item") : null;
      if (!li) return;
      var index = Number(li.dataset.index);
      if (!isNaN(index) && index !== state.active) setActive(index, false);
    });

    window.addEventListener(
      "mousedown",
      function (e) {
        if (!state.open) return;
        if (panel.contains(e.target) || btn.contains(e.target)) return;
        close(false);
      },
      true
    );

    // 内容一变行号就不可信了，直接收起，别留一个说着旧数字的列表
    editor.on("change", function () {
      if (state.open) close(false);
    });

    window.addEventListener("resize", function () {
      if (state.open) close(false);
    });

    // Alt+O：浏览器没占这个组合，和 Ctrl+Shift+O（会被 Chrome 抢去开书签管理器）不冲突
    window.addEventListener(
      "keydown",
      function (e) {
        if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.code !== "KeyO" && e.key !== "o" && e.key !== "O") return;
        e.preventDefault();
        e.stopPropagation();
        if (state.open) close(true);
        else open();
      },
      true
    );
  };
})();
