# Pagefind 浏览器运行文件

这里保存 [Pagefind 1.6.0](https://github.com/Pagefind/pagefind/releases/tag/v1.6.0) 官方 Linux x64 版生成的 `wasm.unknown.pagefind` 原始字节，遵循随附的 [MIT 许可](LICENSE)。加载器同时包含许可文本。这个文件只在浏览器中使用，构建仍由当前平台的原生索引器完成。

同一版本的 macOS 和 Linux 发布包在 WebAssembly 内嵌入了不同的 Rust 构建路径，压缩头也不同。即使索引结果相同，整个搜索目录的摘要和所有引用它的页面仍会变化。周刊固定使用同一份浏览器文件，连同全部索引分片一起计算摘要。

- 来源为 `yarn.lock` 锁定的 [@pagefind/linux-x64 1.6.0](https://registry.npmjs.org/@pagefind/linux-x64/-/linux-x64-1.6.0.tgz)。在干净的 Linux x64 检出执行锁文件安装，再运行 `corepack yarn pagefind --site <中文页面目录> --output-path <空目录>` 即可导出。使用不经过周刊构建脚本的原生输出。
- 该文件共 55,386 字节，SHA-256 为 `7add525659192e7baf940ef743cc052098e5fc45c94462179a59376d5d1bdc74`。首次导入时核对了软件包 SHA-512，确认文件完整出现在包内原生程序中，并与 GitHub Linux 作业的同名文件逐字节一致。
- Pagefind 升级时同步核对新版本、版权文件、运行文件与校验值。复跑两平台的相同提交，对比整份 `dist` 清单及真实浏览器搜索。不要沿用不匹配的运行文件，也不要在验收时略过搜索目录。
