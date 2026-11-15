// console.js —— 控制台输出区
(function () {
  "use strict";

  var JR = (window.JR = window.JR || {});
  var consoleBox = null;

  JR.initConsole = function () {
    consoleBox = document.getElementById("console");
    var clearBtn = document.getElementById("clearBtn");
    clearBtn.onclick = JR.clearConsole;
  };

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
