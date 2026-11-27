// console.js —— 控制台输出区
(function () {
  "use strict";

  var JR = (window.JR = window.JR || {});
  var consoleBox = null;

  JR.initConsole = function () {
    consoleBox = document.getElementById("console");
    var clearBtn = document.getElementById("clearBtn");
    clearBtn.onclick = JR.clearConsole;
    initConsoleResizer();
  };

  // 拖动控制台上沿改高度：默认 200px，拖完记住
  function initConsoleResizer() {
    var wrap = document.querySelector(".console-wrap");
    var bar = document.getElementById("consoleResizer");
    if (!wrap || !bar) return;

    var MIN = JR.CONSOLE_HEIGHT_MIN;
    var dragging = false;
    var dragY = 0;
    var dragH = 0;
    var refreshTimer = null;

    // 拖到底也别把编辑器挤没：上方工具栏 + 编辑区至少留 160px
    // 用固定端点算（控制台底边固定在容器底部，编辑区顶边也固定），
    // 别用 wrap 自己的 top——拖的时候它一直在变，会越拖越受限
    function maxHeight() {
      var container = wrap.parentElement;
      var header = container.querySelector(".header-bar");
      var style = getComputedStyle(container);
      var padTop = parseFloat(style.paddingTop);
      var gap = parseFloat(style.rowGap) || 0;
      var editorTop = container.getBoundingClientRect().top + padTop + header.offsetHeight + gap;
      var wrapBottom = wrap.getBoundingClientRect().bottom;
      return Math.max(MIN, wrapBottom - editorTop - 160);
    }

    function setHeight(px) {
      var h = Math.max(MIN, Math.min(Math.round(px), maxHeight()));
      wrap.style.height = h + "px";
      return h;
    }

    function refreshEditor() {
      // CodeMirror 不会自己感知容器变高变矮，不 refresh 滚动区和光标会错位
      if (JR.state.editor) JR.state.editor.refresh();
    }

    var saved = parseInt(localStorage.getItem(JR.CONSOLE_HEIGHT_KEY), 10);
    if (isFinite(saved)) setHeight(saved);
    else if (window.innerWidth > 768) setHeight(JR.CONSOLE_HEIGHT_DEF);

    bar.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      dragging = true;
      dragY = e.clientY;
      dragH = wrap.getBoundingClientRect().height;
      bar.classList.add("dragging");
      document.body.classList.add("resizing-console");
      if (bar.setPointerCapture) {
        try {
          bar.setPointerCapture(e.pointerId);
        } catch (err) {}
      }
      e.preventDefault();
    });

    bar.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      setHeight(dragH - (e.clientY - dragY));
      // 80ms 最多 refresh 一次，每次都刷会拖不流畅
      if (!refreshTimer) {
        refreshTimer = setTimeout(function () {
          refreshTimer = null;
          refreshEditor();
        }, 80);
      }
    });

    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      bar.classList.remove("dragging");
      document.body.classList.remove("resizing-console");
      if (bar.releasePointerCapture && e.pointerId !== undefined) {
        try {
          bar.releasePointerCapture(e.pointerId);
        } catch (err) {}
      }
      refreshEditor();
      localStorage.setItem(
        JR.CONSOLE_HEIGHT_KEY,
        String(Math.round(wrap.getBoundingClientRect().height))
      );
    }
    bar.addEventListener("pointerup", endDrag);
    bar.addEventListener("pointercancel", endDrag);

    // 双击复位：拖乱了想回默认，不用一点点拖回去
    bar.addEventListener("dblclick", function () {
      setHeight(JR.CONSOLE_HEIGHT_DEF);
      refreshEditor();
      localStorage.setItem(JR.CONSOLE_HEIGHT_KEY, String(JR.CONSOLE_HEIGHT_DEF));
    });

    // 窗口变小后把高度收回可视范围，否则可能把编辑区顶没
    window.addEventListener("resize", function () {
      var current = parseFloat(wrap.style.height);
      if (!current) return; // 没手动拖过就别插手，让 CSS 默认值生效
      setHeight(current);
      refreshEditor();
    });
  }

  // 追加一行输出，并滚到底部
  // [error] 开头的一行单独包一层，好在深/浅色主题下显示出"这是错的"
  // [提示] 开头的是警示（比如疑似死循环），给一个和绿色区分得开的颜色
  JR.log = function (text) {
    if (!consoleBox) return;
    var line = document.createElement("span");
    if (/^\[error\]/.test(text)) line.className = "console-error";
    else if (/^\[提示\]/.test(text)) line.className = "console-warn";
    line.textContent = text + "\n";
    consoleBox.appendChild(line);
    consoleBox.scrollTop = consoleBox.scrollHeight;
  };

  JR.clearConsole = function () {
    if (consoleBox) consoleBox.textContent = "";
  };
})();
