# 数码宝贝桌宠

一只住在桌面上的数码宝贝。**完整的进化链**、**大模型驱动的对话**，而且你怎么对它，决定它长成什么样。

素材和进化数据直接解析自 Vital Bracelet 的 DIM / BE Memory 卡带：**51 张卡、882 只数码宝贝、1472 条进化边**，全部带日文名 / 英文名 / 中文译名。

---

## 玩法

1. **选一颗蛋** — 每块卡带是一条独立血统，51 个起点任选
2. **养** — 喂食、抚摸、夸奖、训练、清洁、斥责，都会累积不同的养育倾向
3. **聊** — 双击它开始对话。大模型每轮会暗中给你的表现打分（温柔度 / 纪律性 / 活跃度）
4. **进化** — 六个阶段：幼年期I → 幼年期II → 成长期 → 成熟期 → 完全体 → 究极体

进化分支由**卡带原生条件**（时长 / 活力值 / PP / 对战次数 / 胜率）**加上你的养育风格**共同决定：

| 养育风格 | 倾向属性 |
|---|---|
| 温柔 | 疫苗种 |
| 严厉 | 病毒种 |
| 均衡 | 数据种 |
| 放养 | 自由种 |

同一颗蛋，不同的养法会长成完全不同的究极体。时间轴按桌宠节奏压缩了约 10 倍，一天之内能走完一条完整的链。

---

## 上手

```bash
npm install

# 从卡带生成数据库（首次必须跑，约 60MB）
python3 tools/build_db.py build/db

npm start
```

生成数据库需要 Python 3 和 Pillow，以及原始的 `.bin` 卡带文件（路径见 `tools/export_nameplates.py` 顶部的 `ROOT`）。

## 配置 AI

右键数码宝贝 → **设置**，或托盘图标 → 设置。

**所有 AI 配置都由你自己填写，程序不内置任何密钥。** 任何兼容 OpenAI `/chat/completions` 的服务都能用：

| 服务 | Base URL | 模型名 |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| OpenRouter | `https://openrouter.ai/api/v1` | `anthropic/claude-sonnet-4` |
| Ollama（本地） | `http://localhost:11434/v1` | `llama3`（API Key 留空） |

Base URL 填到 `/v1` 为止，不要带 `/chat/completions`。填完可以点**测试连接**。

**联网搜索**（可选）：填入 [PPIO](https://ppio.com) 的 token 后，数码宝贝被问到天气、新闻这类实时问题时会自己决定要不要联网查。需要模型支持 function calling，本地小模型可能不支持，留空即关闭。

---

## 操作

| 操作 | 效果 |
|---|---|
| 拖动 | 把它挪到任意位置 |
| 单击 | 摸摸它 |
| 双击 | 打开对话框 |
| 右键 | 快捷菜单（喂食 / 训练 / 对战 / 图鉴 / 设置…） |
| 托盘 | 控制台 / 图鉴 / 设置 / 退出 |

窗口是透明且点击穿透的，只有鼠标真正落在它身上时才会接管，不会挡住下面的东西。

---

## 结构

```
main.js                  Electron 主进程：窗口 / 托盘 / IPC / 存档 / LLM 转发
preload.js               contextBridge
src/
  pet.html               透明置顶的桌宠窗口
  console.html           控制台：选蛋 / 状态 / 图鉴
  settings.html          设置
  engine/
    evolution.js         进化条件判定与分支选择
    care.js              养成数值、衰减、养育风格
    battle.js            简化自动对战（战力 + 属性克制）
  llm/client.js          大模型客户端 + 人格构建 + 隐藏评分解析
  app/                   各窗口的界面逻辑
tools/
  vbcard.py              DIM / BEM 卡带解析器
  build_db.py            产出 build/db/digimon.json + sprites/
  export_nameplates.py   导出名字牌供识别
  merge_names.py         合并中英译名
  reconcile_charts.py    用官方中文图鉴校正译名
```

数据管线的完整说明、格式逆向记录和设计决策见 **[REDESIGN.md](REDESIGN.md)**。

---

## 数据来源与授权

卡带数据解析参考 [cfogrady/VB-DIM-Reader](https://github.com/cfogrady/VB-DIM-Reader)（MIT）。

数码宝贝的精灵图、名称和进化数据版权归 **万代（BANDAI）/ 东映动画**所有，本项目仅供个人学习与研究使用，不含任何卡带数据本身 —— 你需要自备 `.bin` 文件才能生成数据库。
