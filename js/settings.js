// settings.js —— 设置弹窗、主题、字号、自动运行、导入导出、清空确认、运行按钮
(function () {
  "use strict";

  var JR = (window.JR = window.JR || {});

  JR.initSettings = function () {
    var settingsBtn = document.getElementById("settingsBtn");
    var settingsMask = document.getElementById("settingsMask");
    var closeSettingsBtn = document.getElementById("closeSettings");
    var themeBtn = document.getElementById("themeBtn");

    JR.state.isDark = !(localStorage.getItem(JR.THEME_KEY) === "default");
    if (!JR.state.isDark) {
      document.body.classList.add("light-mode");
    }

    // 图标由 CSS 按 body.light-mode 切换，这里只维护提示文案
    function updateThemeBtn() {
      var label = JR.state.isDark ? "切换到浅色" : "切换到暗黑";
      themeBtn.title = label;
      themeBtn.setAttribute("aria-label", label);
    }
    function openSettings() {
      settingsMask.classList.add("show");
      // 上次可能留在输入框里没提交的数字，打开面板时对齐成当前生效的字号
      if (JR.syncFontInputs) JR.syncFontInputs();
    }
    function closeSettings() {
      settingsMask.classList.remove("show");
    }

    // ===== 保存/下载遮罩 =====
    // picker 写入期间页面完全静默，必须给个视觉反馈
    var loadingMask = document.getElementById("loadingMask");
    var loadingText = document.getElementById("loadingText");
    var loadingShownAt = 0;
    var loadingTimer = null;

    function showLoading(text) {
      if (loadingTimer) {
        clearTimeout(loadingTimer);
        loadingTimer = null;
      }
      loadingText.textContent = text;
      loadingMask.classList.add("show");
      loadingShownAt = Date.now();
    }

    // 最少显示 300ms：写入很快时如果立刻消失，会闪一下反而像 bug
    function hideLoading() {
      var wait = Math.max(0, 300 - (Date.now() - loadingShownAt));
      if (loadingTimer) clearTimeout(loadingTimer);
      loadingTimer = setTimeout(function () {
        loadingMask.classList.remove("show");
        loadingTimer = null;
      }, wait);
    }
    settingsBtn.onclick = openSettings;
    closeSettingsBtn.onclick = closeSettings;
    settingsMask.onclick = function (e) {
      if (e.target === settingsMask) closeSettings();
    };
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && settingsMask.classList.contains("show")) {
        closeSettings();
      }
    });
    updateThemeBtn();

    // ===== 字体大小设置 =====
    var editorFontValueEl = document.getElementById("editorFontValue");
    var consoleFontValueEl = document.getElementById("consoleFontValue");
    var editorFontMinusBtn = document.getElementById("editorFontMinus");
    var editorFontPlusBtn = document.getElementById("editorFontPlus");
    var consoleFontMinusBtn = document.getElementById("consoleFontMinus");
    var consoleFontPlusBtn = document.getElementById("consoleFontPlus");

    function readFont(key, conf) {
      var raw = parseInt(localStorage.getItem(key), 10);
      if (Number.isNaN(raw)) return conf.def;
      return Math.min(conf.max, Math.max(conf.min, raw));
    }

    var editorFontSize = readFont(JR.EDITOR_FONT_KEY, JR.FONT_RANGE.editor);
    var consoleFontSize = readFont(JR.CONSOLE_FONT_KEY, JR.FONT_RANGE.console);

    function applyFontSizes() {
      document.documentElement.style.setProperty("--editor-font-size", editorFontSize + "px");
      document.documentElement.style.setProperty("--console-font-size", consoleFontSize + "px");
      // 正在输入的时候别去改框里的值，不然打字会被打断
      if (document.activeElement !== editorFontValueEl) editorFontValueEl.value = String(editorFontSize);
      if (document.activeElement !== consoleFontValueEl) consoleFontValueEl.value = String(consoleFontSize);
      // 字号变化后重算 CodeMirror 的行高与渲染尺寸，末尾留白是按行高算的，跟着一起调
      if (JR.state.editor) JR.state.editor.refresh();
      if (JR.updateTail) JR.updateTail();
    }

    function currentFont(target) {
      return target === "editor" ? editorFontSize : consoleFontSize;
    }

    // 设成某个值：先夹到区间里，再落盘、应用
    function setFont(target, next) {
      var conf = JR.FONT_RANGE[target];
      next = Math.min(conf.max, Math.max(conf.min, next));
      if (next === currentFont(target)) return currentFont(target);
      if (target === "editor") {
        editorFontSize = next;
        localStorage.setItem(JR.EDITOR_FONT_KEY, String(next));
      } else {
        consoleFontSize = next;
        localStorage.setItem(JR.CONSOLE_FONT_KEY, String(next));
      }
      applyFontSizes();
      return next;
    }

    function stepFont(target, delta) {
      setFont(target, currentFont(target) + delta);
    }

    // 数字框：回车或点别处时生效（越界自动夹到区间内），Esc 放弃这次的输入
    function bindFontInput(el, target) {
      var wheelAcc = 0;
      var commit = function () {
        var raw = parseInt(el.value.replace(/[^\d]/g, ""), 10);
        if (Number.isNaN(raw)) {
          el.value = String(currentFont(target));
          return;
        }
        el.value = String(setFont(target, raw));
      };

      el.addEventListener("focus", function () {
        el.select();
      });
      // 输入过程中不动编辑器：边打字边改字号会让整块代码不停重排，看着晃
      el.addEventListener("input", function () {
        var cleaned = el.value.replace(/[^\d]/g, "");
        if (cleaned !== el.value) el.value = cleaned;
      });
      el.addEventListener("blur", function () {
        wheelAcc = 0;
        commit();
      });
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
          el.blur();
        } else if (e.key === "Escape") {
          el.value = String(currentFont(target));
          el.blur();
        }
      });

      // 聚焦状态下滚轮调字号：一格滚轮 = 1px，滚一格就生效，同时吃掉默认滚动，
      // 免得设置面板自己跟着滚。触控板的细碎 delta 先攒够一格再动，不然一动就是好几px
      el.parentNode.addEventListener(
        "wheel",
        function (e) {
          if (document.activeElement !== el) return;
          e.preventDefault();
          wheelAcc += e.deltaY;
          var steps = Math.trunc(wheelAcc / 100);
          if (!steps) return;
          wheelAcc -= steps * 100;
          setFont(target, currentFont(target) - steps);
          el.value = String(currentFont(target));
        },
        { passive: false }
      );
    }

    bindFontInput(editorFontValueEl, "editor");
    bindFontInput(consoleFontValueEl, "console");

    // 打开设置面板时用一遍，保证框里的数字和真正生效的字号一致
    JR.syncFontInputs = function () {
      editorFontValueEl.value = String(editorFontSize);
      consoleFontValueEl.value = String(consoleFontSize);
    };

    editorFontMinusBtn.onclick = function () {
      stepFont("editor", -1);
    };
    editorFontPlusBtn.onclick = function () {
      stepFont("editor", 1);
    };
    consoleFontMinusBtn.onclick = function () {
      stepFont("console", -1);
    };
    consoleFontPlusBtn.onclick = function () {
      stepFont("console", 1);
    };

    applyFontSizes();

    // ===== 自动运行开关 =====
    var autoRunToggle = document.getElementById("autoRunToggle");
    JR.state.autoRun = localStorage.getItem(JR.AUTORUN_KEY) !== "off";
    autoRunToggle.checked = JR.state.autoRun;

    autoRunToggle.onchange = function () {
      JR.state.autoRun = autoRunToggle.checked;
      localStorage.setItem(JR.AUTORUN_KEY, JR.state.autoRun ? "on" : "off");
      if (!JR.state.autoRun) clearTimeout(JR.state.runTimer);
    };

    // ===== 死循环保护开关（默认关闭）=====
    var loopGuardToggle = document.getElementById("loopGuardToggle");
    JR.state.loopGuard = localStorage.getItem(JR.LOOP_GUARD_KEY) === "on";
    loopGuardToggle.checked = JR.state.loopGuard;

    loopGuardToggle.onchange = function () {
      JR.state.loopGuard = loopGuardToggle.checked;
      localStorage.setItem(JR.LOOP_GUARD_KEY, JR.state.loopGuard ? "on" : "off");
      // 按新设置立即重跑一次，效果马上可见（自动运行关闭时不动）
      if (JR.state.autoRun) JR.run();
    };

    // ===== 代码折叠开关 =====
    var foldToggle = document.getElementById("foldToggle");
    foldToggle.checked = JR.state.fold;
    foldToggle.onchange = function () {
      JR.setFold(foldToggle.checked);
    };

    // ===== 主题切换（工具栏按钮，设置在首页右上角）=====
    themeBtn.onclick = function () {
      JR.state.isDark = !JR.state.isDark;
      if (JR.state.isDark) {
        JR.state.editor.setOption("theme", "monokai");
        document.body.classList.remove("light-mode");
        localStorage.setItem(JR.THEME_KEY, "monokai");
      } else {
        JR.state.editor.setOption("theme", "default");
        document.body.classList.add("light-mode");
        localStorage.setItem(JR.THEME_KEY, "default");
      }
      updateThemeBtn();
    };

    // ===== 导入 / 保存 JS 文件 =====
    var importJsBtn = document.getElementById("importJs");
    var saveJsBtn = document.getElementById("saveJs");
    var fileInput = document.getElementById("fileInput");

    importJsBtn.onclick = function () {
      fileInput.click();
    };
    fileInput.onchange = function (e) {
      var file = e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (evt) {
        JR.state.editor.setValue(evt.target.result);
        fileInput.value = "";
        closeSettings();
      };
      reader.readAsText(file);
    };

    // 老的保底方案：浏览器直接下载到默认下载目录
    // 注意：这样下载的文件会被打上「来自网络」标记（Zone.Identifier），
    // 在 Windows 上双击 .js 可能被 Internet 安全设置拦住
    function downloadJs(code) {
      var blob = new Blob([code], { type: "text/plain" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = JR.buildFileName();
      a.click();
      URL.revokeObjectURL(url);
    }

    // 优先用 File System Access API：自己选保存位置，写出的文件不带「来自网络」标记，
    // 保存后能直接打开。不支持、被拒或出错时退回 downloadJs。
    // 返回 true 表示走 picker 分支，false 表示应当由调用方回退。
    function pickAndSaveJs(code) {
      var opts = {
        suggestedName: JR.buildFileName(),
        types: [{ description: "JavaScript 文件", accept: { "text/javascript": [".js"] } }]
      };
      var pending;
      var savedName = "";
      try {
        pending = window.showSaveFilePicker(opts);
      } catch (e) {
        return false; // 同步抛错（如 file:// 下 Origin 不允许），直接回退
      }
      showLoading("正在保存…");
      pending
        .then(function (handle) {
          savedName = (handle && handle.name) || "文件";
          return handle.createWritable().then(function (w) {
            return w.write(code).then(function () { return w.close(); });
          });
        })
        .then(function () {
          hideLoading();
          // 走这条路径浏览器不给下载提示，自己报一条，否则用户不知道存没存上
          JR.log("[log] 已保存 " + savedName);
          closeSettings();
        })
        .catch(function (err) {
          hideLoading();
          // 用户自己点了取消，不要再弹下载框
          if (err && err.name === "AbortError") return;
          downloadJs(code);
          closeSettings();
        });
      return true;
    }

    saveJsBtn.onclick = function () {
      var code = JR.state.editor.getValue();
      if (window.showSaveFilePicker && pickAndSaveJs(code)) return;
      downloadJs(code);
      closeSettings();
    };

    // ===== 代码文件说明：默认只显示操作步骤，原因点「为什么」再展开 =====
    var fileNote = document.getElementById("fileNote");
    var noteToggle = document.getElementById("noteToggle");
    if (fileNote && noteToggle) {
      noteToggle.onclick = function () {
        var open = fileNote.classList.toggle("open");
        noteToggle.textContent = open ? "收起" : "为什么";
        noteToggle.setAttribute("aria-expanded", open ? "true" : "false");
      };
    }

    // ===== 清空确认弹窗 =====
    var clearEditorBtn = document.getElementById("clearEditor");
    var confirmMask = document.getElementById("confirmMask");
    var closeConfirmBtn = document.getElementById("closeConfirm");
    var confirmCancelBtn = document.getElementById("confirmCancel");
    var confirmClearBtn = document.getElementById("confirmClear");

    function openConfirm() {
      confirmMask.classList.add("show");
      // 默认聚焦「取消」，避免误按回车直接清空
      confirmCancelBtn.focus();
    }
    function closeConfirm() {
      confirmMask.classList.remove("show");
      clearEditorBtn.focus();
    }

    clearEditorBtn.onclick = openConfirm;
    closeConfirmBtn.onclick = closeConfirm;
    confirmCancelBtn.onclick = closeConfirm;
    confirmMask.onclick = function (e) {
      if (e.target === confirmMask) closeConfirm();
    };
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && confirmMask.classList.contains("show")) {
        closeConfirm();
      }
    });

    confirmClearBtn.onclick = function () {
      JR.state.editor.setValue("");
      JR.clearConsole();
      closeConfirm();
    };

    // ===== 运行按钮 =====
    var runBtn = document.getElementById("runBtn");
    runBtn.onclick = function () {
      clearTimeout(JR.state.runTimer);
      JR.run();
    };
  };
})();
