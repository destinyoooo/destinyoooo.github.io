# destinyoooo.github.io

> 当前 · 创建于 2025-11-14 17:21 · 更新于 2026-12-28 17:35（北京时间）
>
> 适用于本仓库的 Astro 站点和 `.github/workflows/deploy-pages.yml`。

个人技术博客，收录后端开发、云原生和数据工程文章，以及开源项目与实用工具。

## 目录

- [在线访问](#在线访问)
- [本地开发](#本地开发)
- [写文章](#写文章)
- [热点雷达](#热点雷达)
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
published: 2026-12-28T17:30:40+08:00
tag: [Go, HTTP]
---

## 设置超时

在这里写正文。
```

- `date` 填写编写日期，`published` 填写首次发布的完整时间，包含时分秒和时区。即使当天编写并发布，也要填上发布时间。旧文章没填 `published` 时沿用 `date`。
- 首页、全部文章页和 RSS 按发布时间倒序排列，发布时间完全相同时按编写日期倒序排列。首页展示前三篇，全部文章页按北京时间的发布年份分组，列表不显示每篇文章的日期。
- 详情页按北京时间显示编写日期和发布日期，只显示到日。两个日期相同时只显示发布日期。
- 单个标签可写成 `tag: Go`，多个标签可写成 `tag: [Go, MySQL, ClickHouse]`。点击任一标签可筛选文章，搜索框也支持用 `CK` 查找 ClickHouse。

二级标题生成文章目录，正文参与全文搜索。构建时会发布该目录中的所有文章，包括三篇示例文章。

当前只生成中文站点。要恢复英文版，取消 `src/site.ts` 中 `'en'` 的注释并重新构建。在 `src/posts/en/` 使用同名文件关联译文。

## 热点雷达

`/radar/` 通过 [TrendRadar 的采集模块](https://github.com/sansan0/TrendRadar/blob/a0bf3b4e759b1cc60b0605126548309b46d5700f/trendradar/crawler/fetcher.py) 获取数据，无需配置 AI 服务。搜索框在所选日期和频道内筛选。

- **综合热点** 合并仅有空格、常用标点或大小写差异的标题，先按上榜平台数排序，再比较最高排名。
- **平台热榜** 展示微博、知乎、哔哩哔哩和百度，展开后可查看该平台返回的完整榜单。
- **技术资讯** 汇集掘金、V2EX、GitHub 和热榜中的技术内容。时间线按链接在当天首次被采集的两小时区间分组，采用北京时间。

本地预览雷达时，先在仓库根目录用 Git 和 uv 获取与工作流相同的采集模块并生成数据。

```bash
git clone --filter=blob:none --sparse --revision a0bf3b4e759b1cc60b0605126548309b46d5700f \
  https://github.com/sansan0/TrendRadar.git .astro/TrendRadar
git -C .astro/TrendRadar sparse-checkout set trendradar/crawler
PYTHONPATH=.astro/TrendRadar/trendradar/crawler uv run --with requests==2.33.0 python -B scripts/radar.py
npm run dev
```

再次采集只需执行上面的 Python 命令。单元测试使用 `uv run --with requests==2.33.0 python -B -m unittest discover -s scripts -v`。
生成的 `public/radar/data/` 不提交到仓库。线上工作流使用 `--restore` 从上次发布的 `archive.json` 恢复历史，每天保留最后一次快照。首次发布后才会逐日积累可选日期。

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

在仓库的 Settings → Pages → Build and deployment 中，将 Source 设为 GitHub Actions，避免同时从分支的 `/docs` 目录构建。

推送到 `main`、手动触发或每两小时的定时任务都会启动 GitHub Actions。工作流采集热点后执行 `npm ci` 和 `npm run build`，仅将 `dist/` 发布到 GitHub Pages。定时任务安排在北京时间偶数小时的第 17 分钟，页面显示实际采集时间。
