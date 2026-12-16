每次功能或修复完成并通过验证后，将对应的代码、测试和文档一起提交到本地 Git 仓库。

Android 界面开发遵循[设计系统](docs/设计系统.md)，严格使用 [Chakra 主题](apps/android/src/theme.ts) 中的 Design Token、内置组件与 [ui.tsx](apps/android/src/ui.tsx) 原语，不硬编码色值或零碎像素值，不另起平行 CSS 样式体系（[设计参考.html](docs/设计参考.html) 仅作初期视觉方向快照）。
