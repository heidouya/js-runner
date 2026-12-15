// editor.js —— CodeMirror 初始化、首次进入的光标与聚焦、内容持久化
(function () {
  "use strict";

  var JR = (window.JR = window.JR || {});

  // 行号是基础列，折叠槽是可开关的第二列
  var LINENUMBER_GUTTER = "CodeMirror-linenumbers";
  var FOLD_GUTTER = "CodeMirror-foldgutter";

  // 折叠开关：改配置 + 落盘，关掉时先把已折的段落展开，
  // 否则会留下「看不见但还在」的内容，下次想折回来会莫名其妙
  JR.setFold = function (on) {
    var editor = JR.state.editor;
    if (!editor) return;
    JR.state.fold = on;
    localStorage.setItem(JR.FOLD_KEY, on ? "on" : "off");
    if (on) {
      editor.setOption("gutters", [LINENUMBER_GUTTER, FOLD_GUTTER]);
      editor.setOption("foldGutter", true);
    } else {
      editor.execCommand("unfoldAll");
      editor.setOption("foldGutter", false);
      editor.setOption("gutters", [LINENUMBER_GUTTER]);
    }
    editor.refresh();
  };

  JR.initEditor = function () {
    var savedCode = localStorage.getItem(JR.STORAGE_KEY);
    var savedTheme = localStorage.getItem(JR.THEME_KEY);
    var foldOn = localStorage.getItem(JR.FOLD_KEY) !== "off";
    JR.state.fold = foldOn;

    var editor = CodeMirror(document.getElementById("cm-editor"), {
      value: savedCode ?? JR.defaultCode,
      mode: "javascript",
      theme: savedTheme ?? "monokai",
      lineWrapping: true,
      lineNumbers: true,
      tabSize: 2,
      indentWithTabs: false,
      autoCloseBrackets: true,
      matchBrackets: true,
      // 行号右侧留一条折叠槽：鼠标移到行号上才浮现小箭头，平时不抢视线
      gutters: foldOn ? [LINENUMBER_GUTTER, FOLD_GUTTER] : [LINENUMBER_GUTTER],
      foldGutter: foldOn,
      foldOptions: {
        widget: "⋯",
        rangeFinder: CodeMirror.fold.auto
      },
      hintOptions: {
        completeSingle: false
      },
      extraKeys: {
        "Ctrl-Space": "autocomplete",
        "Ctrl-/": "toggleComment",
        "Cmd-/": "toggleComment",
        "Tab": function (cm) {
          if (cm.somethingSelected()) {
            cm.indentSelection("add");
          } else {
            cm.replaceSelection("  ", "end");
          }
        },
        "Shift-Tab": function (cm) {
          cm.indentSelection("subtract");
        }
      }
    });
    JR.state.editor = editor;

    // ===== 末尾留白 =====
    // 最后一行下面留一段可以滚动的空白（相当于 VS Code 的「滚动到末行之外」）。
    // 折叠靠底部的代码块时，内容变矮的那部分先从这里扣，视野不会被顶下去。
    // 高度按编辑器视口的比例算，交给 CSS 的 --cm-tail 接住；
    // CodeMirror 的滚动高度是它自己算的（内容高 + .CodeMirror-lines 的上下内边距），
    // 所以改完留白要 refresh 一次让它重新量。
    var wrapper = editor.getWrapperElement();

    // ===== 局部折叠：光标停在哪都能折 =====
    // CM 自带的 fold 只从光标所在行往前一行找 {，光标停在块中间（这才是最常见的情况）就找不到范围、
    // 什么都不做，等于必须先把光标挪到 { 后面才能按。这里放宽成「折光标所在的那一块」：
    // 先在光标处按原逻辑试一次（注释块、光标正好在 { 后面这两种照旧），
    // 不行再从光标行往上逐行试该行的每个 { 和 /*，第一个把光标包住的范围就是最内层的那块
    var cmpPos = function (a, b) {
      return a.line - b.line || a.ch - b.ch;
    };
    var rangeHas = function (r, p) {
      // 按行判断，不按字符：光标停在 `function f() {` 的行首（{ 的左边）时也该算在这一块里，
      // 否则点着行号就能折、停在行首反而折不了，很难解释
      return r.from.line <= p.line && p.line <= r.to.line;
    };
    var sameRange = function (a, b) {
      return cmpPos(a.from, b.from) === 0 && cmpPos(a.to, b.to) === 0;
    };
    var foldedRanges = function () {
      var out = [];
      var marks = editor.getAllMarks();
      for (var i = 0; i < marks.length; i++) {
        if (marks[i].__isFold) out.push(marks[i].find());
      }
      return out;
    };
    var rangeAtCursor = function () {
      var cur = editor.getCursor();
      var list = [];
      var add = function (r) {
        if (!r || !rangeHas(r, cur)) return;
        for (var i = 0; i < list.length; i++) if (sameRange(list[i], r)) return;
        list.push(r);
      };
      add(CodeMirror.fold.auto(editor, cur));
      // 逐行向上把包住光标的每一层都收进来；不含括号的行直接跳过，代价可以忽略
      for (var line = cur.line; line >= 0; line--) {
        var text = editor.getLine(line);
        var idx;
        var from = 0;
        while ((idx = text.indexOf("{", from)) >= 0) {
          add(CodeMirror.fold.auto(editor, CodeMirror.Pos(line, idx + 1)));
          from = idx + 1;
        }
        var comment = text.indexOf("/*");
        if (comment >= 0) add(CodeMirror.fold.auto(editor, CodeMirror.Pos(line, comment)));
      }
      // 由内到外挑第一个还没折的：连按两次就是「先折里面这层，再折外面那层」，
      // 而不是在已折的那块上再折一次（那样 CM 会当成切换，直接把刚折的展开）
      list.sort(function (a, b) {
        return cmpPos(b.from, a.from);
      });
      var folded = foldedRanges();
      for (var i = 0; i < list.length; i++) {
        var hit = false;
        for (var j = 0; j < folded.length; j++) {
          if (sameRange(list[i], folded[j])) {
            hit = true;
            break;
          }
        }
        if (!hit) return list[i];
      }
      return null;
    };
    // 展开同理：CM 的 unfold 只认「光标正好在折叠的起始行」，
    // 而折叠完成后 CM 会把光标挪到块的 } 那边，用户接着按 ] 就展不开了。
    // 这里直接按标记找：光标落在哪条折叠标记里就展开哪条；
    // 光标已经不在任何折叠里（刚折完被挪出去了）就展开离光标最近的那条——
    // 连按 ] 就是一层一层往外拆，正好和折叠对称
    var unfoldAtCursor = function () {
      var cur = editor.getCursor();
      var marks = editor.getAllMarks();
      var i;
      var best = null;
      var bestGap = Infinity;
      var range;
      for (i = 0; i < marks.length; i++) {
        if (!marks[i].__isFold) continue;
        range = marks[i].find();
        if (cmpPos(range.from, cur) <= 0 && cmpPos(cur, range.to) <= 0) {
          marks[i].clear();
          return true;
        }
        var gap = Math.min(Math.abs(range.from.line - cur.line), Math.abs(range.to.line - cur.line));
        if (gap < bestGap) {
          bestGap = gap;
          best = marks[i];
        }
      }
      if (best) {
        best.clear();
        return true;
      }
      return false;
    };

    // ===== 折叠快捷键 =====
    // 不能用 extraKeys 里的 "Ctrl-Shift-["：按住 Shift 时浏览器给的 event.key 是 "{"，
    // CM 拿到的名字就成了 "Shift-Ctrl-{"，跟 "Ctrl-Shift-[" 永远对不上，所以局部折叠一直按不出来
    // （Ctrl-Alt-[ 之所以好使，是因为 Alt 不改变字符）。改用 e.code 认物理键，
    // 不管 Shift 有没有按下、键盘布局是什么，左右方括号都认得出来。
    // 监听挂在 window 的捕获阶段：CM 的输入框自己也在 keydown 上做事，
    // 挂在 wrapper 上抢不到这两个键，挂在 window 上先一步接管，再用 contains 限定只在编辑器里生效
    window.addEventListener(
      "keydown",
      function (e) {
        if (!wrapper.contains(e.target)) return;
        if (!(e.ctrlKey || e.metaKey)) return;
        var code = e.code;
        var isLeft = code === "BracketLeft" || (!code && (e.key === "[" || e.key === "{"));
        var isRight = code === "BracketRight" || (!code && (e.key === "]" || e.key === "}"));
        if (!isLeft && !isRight) return;
        var cmd = null;
        if (e.shiftKey && !e.altKey) {
          cmd = isLeft ? "fold" : "unfold";
        } else if (e.altKey && !e.shiftKey) {
          cmd = isLeft ? "foldAll" : "unfoldAll";
        }
        if (!cmd) return;
        // 吃掉这次按键，否则 "{" 会被打进正文，CM 自己也可能再折一次（两次折叠会互相抵消）
        e.preventDefault();
        e.stopPropagation();
        if (cmd === "fold") {
          var range = rangeAtCursor();
          // 找不到可折的块就什么都不做。不退回 CM 的 fold：那个命令在已折叠的位置是「切换」，
          // 手快连按两下会把刚折的又展开，看着像快捷键抽风
          if (range) editor.foldCode(range.from);
          return;
        }
        if (cmd === "unfold") {
          if (unfoldAtCursor()) return;
          return;
        }
        editor.execCommand(cmd);
      },
      true
    );
    var tailBase = 0; // 基础留白，跟着编辑器视口高度变
    var tailExtra = 0; // 折叠时临时加厚，让视野别被顶下去
    var lastTop = 0; // 折叠前记下的滚动位置
    var tailTimer = null;

    var applyTail = function () {
      wrapper.style.setProperty("--cm-tail", tailBase + tailExtra + "px");
    };

    // 真实行高：优先量 CodeMirror 自己记的行间距（大字号下 defaultTextHeight()
    // 会比实际排出来的矮一两像素），行太少就退回它的默认值
    var lineHeight = function () {
      var def = editor.defaultTextHeight() || 20;
      if (editor.lineCount() > 3) {
        var gap = editor.heightAtLine(3, "local") - editor.heightAtLine(2, "local");
        // 前几行有折行时，这个差是好几个行高，不能当行高用；和默认值差得不多才采信
        if (gap > 4 && Math.abs(gap - def) < def * 0.3) return gap;
      }
      return def;
    };

    // 先给个估计值：视口高减一行高。减 8 是因为 .CodeMirror-lines 上下那 4px 内边距
    // 本来就计入 CM 的滚动高度，留白里要把这 8px 扣掉
    var estimateTail = function () {
      var h = wrapper.clientHeight;
      if (!h) return;
      var guess = Math.max(0, Math.round(h - lineHeight() - 8));
      if (guess === tailBase) return;
      tailBase = guess;
      applyTail();
    };

    // 结尾那几行常常是空行（文件以换行结尾），按「最后一行有字的行」对齐：
    // 否则滚到最深时顶部停在一个空行上，一整屏看起来像什么都没了
    var tailLine = function () {
      var last = editor.lastLine();
      for (var i = last; i >= 0 && i > last - 20; i--) {
        if (editor.getLine(i).trim() !== "") return i;
      }
      return last;
    };

    // 只靠公式不够：CM 记的总高和实际排版高度并不严格相等（大字号下能差出一行），
    // 所以再实测校正——让「滚到最深」时末行正好落在视口第一行的位置。
    // charCoords 拿的是内容坐标，不用真的滚动，不会闪
    var correctTail = function () {
      var h = wrapper.clientHeight;
      if (!h) return;
      var lh = lineHeight();
      var sc = editor.getScrollerElement();
      editor.refresh();
      var last = tailLine();
      for (var i = 0; i < 3; i++) {
        var bottom = editor.charCoords({ line: last, ch: 0 }, "local").bottom;
        // 内容不满一屏：不需要留白，有反而会凭空多出可滚的空白
        if (bottom <= h) {
          if (tailBase) {
            tailBase = 0;
            applyTail();
            editor.refresh();
          }
          return;
        }
        var over = Math.round(bottom - lh - (sc.scrollHeight - sc.clientHeight));
        if (Math.abs(over) <= 1) return;
        // 差了一屏以上说明量到的值不可信（比如末行被折在里面），别硬调
        if (Math.abs(over) > h) return;
        tailBase = Math.max(0, tailBase + over);
        applyTail();
        editor.refresh();
      }
    };

    var measureTail = function (immediate) {
      estimateTail();
      clearTimeout(tailTimer);
      if (immediate) {
        correctTail();
      } else {
        // 拖控制台分隔条时会连着触发，量一次就够，等停手再校正刷新
        tailTimer = setTimeout(correctTail, 120);
      }
    };

    // 留白跟着行高走，改字号之后要重算一次：
    // 编辑器容器尺寸没变，ResizeObserver 不会触发，得由设置面板叫一声。
    // 滚轮连滚时这里会被连着叫，用一帧合并，只算最后一次
    var tailFrame = null;
    JR.updateTail = function () {
      if (tailFrame) return;
      tailFrame = requestAnimationFrame(function () {
        tailFrame = null;
        measureTail(true);
      });
    };

    // 折叠/展开让内容变矮后，浏览器会把滚动条往下压，视野就跟着跳。
    // 折叠前记下滚动位置，折叠后按需要把留白补厚，让末尾空白替这段消失的高度兜底，
    // 剩下的代码原地不动。
    // 被压下去多少就补多少留白；用真实滚动位置判断，不猜内容高度
    var holdView = function () {
      var clientH = editor.getScrollInfo().clientHeight;
      if (!clientH) return;
      var sc = editor.getScrollerElement();
      // 先退回基础留白：展开时内容变高，滚动条自然放开，视野自己就回来了
      if (tailExtra) {
        tailExtra = 0;
        applyTail();
        editor.refresh();
      }
      for (var i = 0; i < 4; i++) {
        editor.scrollTo(null, lastTop);
        var short = Math.round(lastTop - sc.scrollTop);
        if (short <= 1) return;
        // 要补的加一屏还兜不住（比如「全部折叠」）就别撑了，按原来的方式让浏览器收滚动条
        if (tailExtra + short > clientH) {
          if (tailExtra) {
            tailExtra = 0;
            applyTail();
            editor.refresh();
          }
          return;
        }
        tailExtra += short;
        applyTail();
        editor.refresh();
      }
    };

    // 折叠槽上的小箭头没有提示，鼠标停上去看不出能按、更看不出有快捷键。
    // 折叠槽是 CM 自己渲染的，没有钩子，就按 class 补 title
    var setFoldTitle = function (el) {
      if (!el || !el.classList) return;
      if (el.classList.contains("CodeMirror-foldgutter-open")) {
        el.title = "收起这一段（Ctrl+Shift+[）";
      } else if (el.classList.contains("CodeMirror-foldgutter-folded")) {
        el.title = "展开这一段（Ctrl+Shift+]）";
      }
    };
    var refreshFoldTitles = function () {
      var list = wrapper.querySelectorAll(
        ".CodeMirror-foldgutter-open, .CodeMirror-foldgutter-folded"
      );
      for (var i = 0; i < list.length; i++) setFoldTitle(list[i]);
    };
    // 鼠标移进折叠槽时补一次：浏览器要停半秒才弹提示，这时候补得上。
    // 同样挂 window 捕获阶段（挂在 wrapper 上收不到 CM 内部元素的事件），只认编辑器里的那一下
    window.addEventListener(
      "mouseover",
      function (e) {
        if (!wrapper.contains(e.target)) return;
        setFoldTitle(e.target);
        if (e.target.parentNode) setFoldTitle(e.target.parentNode);
      },
      true
    );

    // 折叠事件是在 CodeMirror 还没排完版的时候发出的，高度量不准，
    // 等下一帧再对位就不会算错
    var holdFrame = null;
    var scheduleHold = function () {
      if (holdFrame) return;
      holdFrame = requestAnimationFrame(function () {
        holdFrame = null;
        holdView();
        // 折过之后箭头的 class 从 open 变 folded，提示文案跟着换
        refreshFoldTitles();
      });
    };

    var snapshotTop = function () {
      lastTop = editor.getScrollInfo().top;
    };
    // 折叠的入口就两种：点行号右边的小箭头、按快捷键，都在 mousedown/keydown 之后动手，
    // 所以在这里先记下滚动位置，来得及。和折叠快捷键一样挂在 window 捕获阶段，
    // 只认落在编辑器里的那一下，点工具栏、点设置面板都不动它
    window.addEventListener("mousedown", function (e) {
      if (wrapper.contains(e.target)) snapshotTop();
    }, true);
    window.addEventListener("keydown", function (e) {
      if (wrapper.contains(e.target)) snapshotTop();
    }, true);
    editor.on("fold", scheduleHold);
    editor.on("unfold", scheduleHold);

    measureTail(true);
    if (window.ResizeObserver) {
      new ResizeObserver(function () {
        measureTail(false);
      }).observe(wrapper);
    } else {
      window.addEventListener("resize", function () {
        measureTail(false);
      });
    }

    // 首次进入（本地没有保存过代码）时默认内容为 defaultCode，
    // 让光标落在第二行并聚焦编辑器；若页面在后台标签打开，浏览器会忽略脚本聚焦，
    // 等窗口首次获得焦点后再聚焦一次
    var isFirstVisit = savedCode === null;

    if (isFirstVisit) {
      editor.setCursor({ line: 1, ch: 0 });
    }

    if (isFirstVisit || savedCode === "") {
      var focusEditor = function () {
        editor.focus();
        if (isFirstVisit) editor.setCursor({ line: 1, ch: 0 });
      };
      if (document.hasFocus()) {
        focusEditor();
      } else {
        window.addEventListener("focus", focusEditor, { once: true });
      }
    }

    // 编辑内容随时落盘，并按设置决定是否自动运行
    editor.on("change", function () {
      // 手改了内容（或清空/导入）就把折叠时加厚的那点留白收回去，
      // 不然代码删光了底下还剩一段莫名其妙能滚的空白
      if (tailExtra) {
        tailExtra = 0;
        applyTail();
        editor.refresh();
      }
      localStorage.setItem(JR.STORAGE_KEY, editor.getValue());
      // 内容长短变了，末尾留白要跟着重算：粘贴进来一百行要能滚出空白，
      // 清空之后底下那截空白也得收回去（防抖到停手再算，打字时不折腾）
      measureTail(false);
      JR.debounceRun();
    });
  };
})();
