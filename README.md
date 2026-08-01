# WeChat Mini Games

用于集中管理多个微信小游戏项目。每个小游戏都是一个可以独立开发、导入微信开发者工具和发布的子项目。

## 目录结构

```text
WeChatMiniGames/
├─ games/       # 各个小游戏项目
├─ shared/      # 多个游戏可复用的代码、素材与工具
├─ docs/        # 仓库级设计文档、开发规范与记录
├─ .gitignore
└─ README.md
```

## 游戏目录命名

- 游戏目录直接使用游戏名称，不使用 `game-one`、`game-two` 等占位名称。
- 推荐使用简短、稳定的英文小写名称，多个单词之间使用连字符，例如 `memory-match`。
- 每个游戏目录应包含自己的 `README.md` 和微信开发者工具项目配置。
- 游戏应尽量保持独立；只有确实需要被多个游戏复用的内容才放入 `shared/`。

## 新增游戏

在 `games/` 下以游戏名称创建目录，例如：

```text
games/
└─ memory-match/
   ├─ miniprogram/
   ├─ project.config.json
   └─ README.md
```

实际结构可以根据所采用的游戏引擎或开发框架调整。

