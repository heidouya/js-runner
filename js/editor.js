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
        "Ctrl-Shift-[": "fold",
        "Ctrl-Shift-]": "unfold",
        "Ctrl-Alt-[": "foldAll",
        "Ctrl-Alt-]": "unfoldAll",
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
      localStorage.setItem(JR.STORAGE_KEY, editor.getValue());
      JR.debounceRun();
    });
  };
})();
