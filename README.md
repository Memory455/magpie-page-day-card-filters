# Day Card Filters · 每日用量卡筛选版

A Magpie page that turns a day, a week, a month or all of your usage into a receipt you can copy or save as a PNG. Filter it using the same request fields as **Usage → Requests**.

基于 [Magpie 社区的 Day card 0.3.8](https://github.com/magpie-community/plugins/tree/6390850771bcac7a8afc300cb2bca93d052ca516/packages/day-card)，保留背景、日期、缩放和 PNG 导出，新增「用量 → 请求」风格的组合筛选。

![The filter panel and a receipt with sample usage](filters-preview.png)

## Install · 安装

Open **Plugins → Discover** in Magpie and search for **Day Card Filters**, or install from GitHub.

```sh
magpie plugin add github:Memory455/magpie-page-day-card-filters
```

安装后，在 Magpie 侧栏打开「插件 → 每日用量卡 · 筛选」。点「筛选」选择条件，点「清空筛选」恢复完整账单。已在 Magpie 0.1.6631 上测试。Magpie 会自动启动插件的本地服务。

## Request filters · 筛选条件

- Agent, provider, model, account, purpose, computer, gateway key, source, status and keyword.
- Combine conditions and carry them across dates and ranges. The model and keyword fields are mutually exclusive, as they are in Magpie's request page. A new page starts with all requests. If Magpie keeps the page in memory, returning to it refreshes the data and keeps your picks.
- The receipt recalculates cost, requests, errors and tokens using Magpie's ledger. Filtered model rows include the provider so the same model can be distinguished across providers. The PNG marks the result as filtered and leaves account names, gateway key names and search text out of the image.
- 「失败」包含至少一次尝试失败的请求。「错误」只统计最终失败。「重试成功」包含重试后获得回复的请求。
- 筛选后的卡片省略连续使用天数和历史日均对比。网关返回逐日统计时，周、月和累计卡片会显示活跃天数及活跃日均。

## Local data · 本地数据

The plugin's Bun host serves the page on loopback, port `3495` by default. The `port` plugin option can change this. Magpie Web serves the page through its existing proxy. The service reads the local gateway's `GET /v1/magpie/usage/requests` and sends only aggregates and filter choices to the page. Magpie's `usage:day` read provides the unfiltered receipt, date range, and display settings. There is no separate telemetry or upload.

Open **Filters** to prepare an in-memory snapshot of the current range. The page recalculates the receipt locally. A new keyword searches an index in the existing plugin service. Nothing polls in the background. Return to the plugin, change the date or period, or click **Refresh usage** to fetch current data.

- 首次展开「筛选」时，插件按顺序读取当前区间的请求，最多每页 500 条。只看原始账单时不会扫描请求明细。历史较长时首次准备可能需要几秒。
- 看到「本地筛选」和更新时间后，切换供应商、模型等条件、清空筛选或收起再展开面板都不会重新查询网关。新关键词由现有插件服务在内存中搜索。页面只接收分组统计和选项，搜索索引最多保留 4 份，闲置 30 分钟后过期，插件不把缓存写入磁盘。
- 页面停留期间不会自动轮询。重新进入插件、切换日期或日／周／月／全部、点击「今天」旁的刷新按钮会重新读取用量。面板关闭且没有筛选条件时，明细会等到下次展开再读取。
- 超过 5 万条、分页不完整或汇总校验不一致时，面板会提示改用网关查询，并在本页保留最近 12 个筛选组合的结果。网关限流或繁忙时，插件会按较短的等待提示重试一次。

请求日期使用本机网关的用量时区。通过 Magpie Web 跨时区查看时，可在 Magpie 的用量设置中指定时区，使两边的日期划分一致。筛选查询失败时会隐藏旧卡片并暂停导出，重试或清空条件即可恢复。

## Development · 开发

Install the checked-out folder using `magpie plugin add .` from the repository root. Stop the GitHub copy first if both use the same local port. The included tests use synthetic usage records.

```sh
npm test
bun test ./day-card.test.mjs
npm install --ignore-scripts
npm run test:browser
```

The browser test uses Chromium. Set `CHROMIUM` to its executable path and `DAY_CARD_PLAYWRIGHT` to an existing `playwright-core` install if needed. Run the browser test where localhost listening is allowed.

## Credits · 来源

[Day card by magpie-community](https://github.com/magpie-community/plugins/tree/main/packages/day-card) is MIT-licensed. Its receipt design follows [nowdex](https://nowdex.app). See [LICENSE](LICENSE), [NOTICE](NOTICE) and the [font license](page/fonts.LICENSE.txt). This repository is maintained independently.
