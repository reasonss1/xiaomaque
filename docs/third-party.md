# 第三方组件与格式参考

- AI 接入使用 [Model Context Protocol 官方 TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) 和 Zod。工具划分参考[语雀官方 MCP](https://github.com/yuque/yuque-mcp-server)，小麻雀的 MCP 工具直接操作自托管私库。
- 本版的麻雀标志和 [74 个界面图标](../static/icons.svg)由小麻雀项目绘制，采用项目的 MIT 许可证。旧版使用的 Lucide 图标保留[原许可说明](../static/lucide-license.txt)。
- [CodeMirror 6](https://codemirror.net/) 和 [jsdiff](https://github.com/kpdecker/jsdiff) 由 npm 安装，编辑和对比时由本机加载。编辑器由 [esbuild](https://esbuild.github.io/) 构建。随包许可可在本机的 `/library/vendor/editor-licenses.txt` 和 `/library/vendor/diff.LICENSE.txt` 查阅。
- 语雀同步使用 [yuque-open-cli](https://github.com/yuque/yuque-open-cli) 的客户端。小麻雀是独立项目。
- [Yuque Exporter](https://github.com/Clov614/yuque-exporter) 的文件夹结构和 Markdown 元数据是小麻雀识别导出包的依据。[yuque2markdown](https://github.com/alswl/yuque2markdown) 是解析湖文件时参考的项目。两者均无需安装。
- 服务、文档转换和测试的依赖由 npm 安装。版本和包来源见 [package-lock.json](../package-lock.json)。各依赖的许可适用于相应组件。

## 组件许可

[小麻雀的 MIT 许可证](../LICENSE)适用于本项目自有代码。第三方组件的版权和许可仍归各自作者。重新分发时请保留相应声明。以下为主要依赖，详细版本以锁文件为准。

| 许可 | 组件 |
| --- | --- |
| MIT | CodeMirror、Lezer、esbuild、Express、markdown-it、sanitize-html、语雀 CLI、Zod 等 |
| Apache-2.0 | MCP TypeScript SDK、Playwright |
| BSD-3-Clause | jsdiff、bcryptjs、@hapi/iron |
| BSD-2-Clause | Mammoth |
| ISC | YAML |
| MIT 或 GPL-3.0-or-later | JSZip 在本项目中选用 MIT |

间接依赖还包括 PSF-2.0 的 argparse、同时含 MIT 和 Zlib 声明的 pako。依赖包内的 LICENSE 和 NOTICE 文件应随相应代码保留。

## 项目介绍和配图

小麻雀是独立维护的自托管笔记库。介绍迁移功能时，请写清导出工具、文件格式和导入步骤。宣传配图只使用小麻雀自己的标志、插图和虚构笔记截图，不使用语雀的标志、截图或界面图。性能数据请附上测试条件和复现方法，避免没有实测依据的速度或易用性比较。
