# destinyoooo.github.io

> 当前 · 创建于 2025-11-14 17:21 · 更新于 2026-12-28 15:38（北京时间）
>
> 适用于本仓库的 Astro 站点和 `.github/workflows/deploy-pages.yml`。

个人技术博客，收录后端开发、云原生和数据工程文章，以及开源项目与实用工具。

## 目录

- [在线访问](#在线访问)
- [本地开发](#本地开发)
- [写文章](#写文章)
- [金价换算工具](#金价换算工具)
- [目录结构](#目录结构)
- [部署](#部署)

## 在线访问

- 站点首页：[https://destinyoooo.github.io/](https://destinyoooo.github.io/)
- 金价换算工具：[https://destinyoooo.github.io/goldprice/](https://destinyoooo.github.io/goldprice/)

## 本地开发

使用 Node.js 24 和 npm，在仓库根目录执行以下命令。

```bash
npm ci
npm run dev
```

打开终端显示的本地地址。提交前执行 `npm run check` 和 `npm run build`，再用 `npm run preview` 检查构建结果。

## 写文章

在 `src/posts/zh/` 新建 Markdown 文件。例如 `go-context.md` 对应 `/posts/go-context/`。

```markdown
---
title: Go 中的请求超时
description: 用一个 HTTP 请求介绍超时如何传递。
date: 2026-12-28
tag: Go
---

## 设置超时

在这里写正文。
```

首页按日期展示最新三篇文章。二级标题生成文章目录，正文参与全文搜索。构建时会发布该目录中的所有文章，包括三篇示例文章。

当前只生成中文站点。要恢复英文版，取消 `src/site.ts` 中 `'en'` 的注释并重新构建。在 `src/posts/en/` 使用同名文件关联译文。

## 金价换算工具

这个工具用于在国际金价和国内金价之间做快速换算。

支持：

- 国际金价 `美元/盎司` 转国内金价 `人民币/克`
- 国内金价 `人民币/克` 转国际金价 `美元/盎司`
- 自动获取 `USD/CNY` 汇率
- 自动汇率不可用时手动输入汇率

换算依据：

```text
1 金衡盎司 = 31.1034768 克

国内金价 = 国际金价 * 美元兑人民币汇率 / 31.1034768
国际金价 = 国内金价 * 31.1034768 / 美元兑人民币汇率
```

> 说明：计算结果是理论换算值。国内品牌金价、回收价可能包含工费、税费、品牌溢价或回收折价，和理论值会有差异。

## 目录结构

```text
.
├── src/
│   ├── pages/              # 博客路由和金价换算入口
│   ├── components/         # 首页插图、资源列表、文章列表和搜索
│   ├── posts/              # Markdown 文章
│   ├── Layout.astro        # 导航与主题
│   ├── site.css            # 公共样式
│   └── site.ts             # 语言与文章列表
├── public/goldprice/       # 金价换算脚本和样式
└── .github/workflows/
    └── deploy-pages.yml    # GitHub Pages 自动部署
```

## 部署

推送到 `main` 分支后，GitHub Actions 执行 `npm ci` 和 `npm run build`，仅将 `dist/` 发布到 GitHub Pages。
