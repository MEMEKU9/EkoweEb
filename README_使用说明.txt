EkoweEb v16 — 官方阅读器直接跳转版

这版修复的是漫画点击后 404、空白、奇怪桌面版界面的问题。

旧版流程：
卡片 → 本地 reader.html → iframe 内嵌 Archive.org

v14 流程：
卡片 → 当前标签页直接进入 Archive.org 官方阅读页

为什么要改：
1. iframe 的 load 事件即使加载到 404 也会触发，旧版会把失败误判成成功。
2. Internet Archive 的 texts 条目不一定都有 BookReader，手工拼接 /embed/ 地址可能返回 404。
3. 第三方阅读器放进 iframe 后会受到跨域、站点布局和移动端适配限制。

注意：
- 跳转动作本身会立即发生；官方页面实际显示速度仍取决于 Archive.org 网络速度。
- 点击浏览器“返回”可回到 EkoweEb。
- 由于阅读过程发生在 Archive.org 页面，EkoweEb 无法跨域读取你在官方阅读器内翻到了第几页；只能保留跳转前已有的历史页码。
- reader.html / reader.js 保留用于兼容旧缓存，但现在也会直接跳到官方页面，不再使用 iframe。


v15 漫画阅读方式：点击漫画后进入本地 reader.html，官方 BookReader 在 EkoweEb 的 iframe 中显示，不会跳转覆盖到官网。漫画列表仅请求带翻页扫描文件的公开条目。
