# 从需求到可审核用例 · 三个 GitHub 项目源码调研

**结论**　优先借鉴 Spec2QA 的证据校验、AITestCraft 的按需补缺、TestCaseDesign 的逐项评审。V1.6.0 先解决两类错误——需求被漏掉，以及原句找对了、预期却写反了。保留现有 Node.js、SQLite、飞书原生思维笔记和人工审核流程。

[实施方案与验收标准](../plan-v1.6.md) · [本地复现实验](v1.5-quality-probe.mjs)

## 1. 研究边界

主分支检出时的提交如下。下文外部源码链接固定到这些提交。核查了入口、编排、提示词、数据结构、异常路径、测试及许可文件。第三方部分是静态分析，未安装依赖、运行服务、验证外部模型效果或使用第三方配置。当前项目以 [V1.5.0 a9afcb4](https://github.com/wan88888/qa-requirement-agent/tree/a9afcb4bead7580569ffefff2f2b89cd9de92c3a) 为基线，运行了本地测试和内存样例。没有以作者宣称的准确率或成本作为选型依据。

| 仓库与快照 | 源码定位 | 复用决定 |
| --- | --- | --- |
| [Spec2QA fb6829e](https://github.com/TCL666L/Spec2QA/tree/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8) | Python、LangGraph、结构化测试设计和独立评测 | 借鉴证据绑定、保留版本、离线评测。浏览器执行延后。 |
| [AITestCraft 7d8c1bf](https://github.com/liwanlei/AITestCraft/tree/7d8c1bf3daa35bedffb7fcc20840420586ffc2af) | Python、节点工作流、模块并行和恢复 | 在现有任务中实现有限阶段和增量补缺。保留本地 JSON 契约。 |
| [TestCaseDesign ffd11a0](https://github.com/dazhuang778/TestCaseDesign/tree/ffd11a0130ffd88d155f87130c99b0d6a793a658) | Claude Code Skills 编排、Python 校验和飞书读写 | 借鉴评审项、建议分级和修订对照。保留原生思维笔记。 |

### V1.5.0 的六项可重复观察

在仓库根目录用 Node.js 24 运行 `node docs/research/v1.5-quality-probe.mjs`。脚本只调用本地纯计算和内存对象，未连接模型、飞书或数据库。输入有两条明确规则，第一条要求昵称 2 至 8 个字符且超限拒绝保存，第二条规定离线保留草稿。故意只生成一条用例，输入 9 个字符却预期保存成功。

| 观察 | 实际结果 | 对设计的影响 |
| --- | --- | --- |
| 1. 引文正确、预期相反 | `evidence=text`，`needsConfirmation=false` | 单独检查规则、输入和预期的方向。 |
| 2. 离线规则完全没被引用 | 初始候选需求点只有 1 条 | 先从原始快照独立提取规则，避免从已有用例反推全部范围。 |
| 3. 故意把唯一候选确认为完整基线并采纳错误用例 | 覆盖率 1/1，已执行 0 | 该比例忠实反映了人工圈定的范围。显示分母和未纳入范围的提示，避免被理解为整份文档已验证。 |
| 4. 步骤和预期都为空字符串 | 通过生成结果结构校验 | 在生成结果入口增加去空白校验，与手工编辑对齐。 |
| 5. 两个位置有相同原句 | 新用例命中正文，历史复用上下文判定为不唯一 | 新增来源块 ID，旧数据匹配多处时要求选位置。 |
| 6. 新增一条与旧引用无关的规则 | 正文新增 1 行，影响旧用例 0 条 | 变更页分别列出新增待设计规则、受影响的旧用例。 |

这些是**合成反例**，不能用来推算真实模型的错误率。第 3 项依赖模拟审核者错误地确认范围并采纳用例，系统没有自行采纳。现有 [基线测试](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/tests/quality.test.js#L21-L32) 已保护未确认时的空值语义。此次本地 `npm test` 共 141 项通过。

## 2. Spec2QA · 把引用、判断和执行分开

**调用链**　需求提取 → 页面观察 → 测试设计 → 规则校验和语义复核 → 有条件修订 → 版本确认。另有独立评测入口，日常生成无需逐样本评测。[设计图入口](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/agents/test_design.py#L239-L321) · [评测服务](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/quality.py#L317-L365)

| 核查项 | 实际机制 | 本项目怎么用 |
| --- | --- | --- |
| 来源核验 | 每条需求带来源 ID 和引文，抽取后按对应来源校验，区间上下限也必须出现在引用内。结构中将预期依据与假设区分。[数据结构](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/qa_schema.py#L37-L56) · [提取校验](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/agents/test_design.py#L250-L277) | 将来源绑定到已有 `source.blocks[].id`。图像观察、历史知识和人工补充分别标注。数值校验还需校对字段、单位、否定词和区间开闭。 |
| 两层评审 | 规则检查无效关联、重复、边界输入及预期，再将设计和证据交给语义角色。语义失败保留已发现问题，无法确认时转人工。[一致性检查](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/agents/test_design.py#L40-L84) · [规则与语义合并](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/agents/test_design.py#L87-L200) | 用本地确定性检查兜底。新模型请求只返回问题及证据，不能覆盖已成立的冲突。页面元素、选择器相关规则本期不移植。 |
| 有限修订 | 初次设计判为需修改时再生成并复核一次，手动编辑路径跳过自动重写。保存校验期望版本，确认仅针对最新版本。[修订分支](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/agents/test_design.py#L290-L305) · [版本事务](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/qa_store.py#L139-L164) | 补缺仅追加待审草稿，改动旧条目走差异确认。复用现有修订号与事务，避免覆盖人工修改。 |
| 效果评估 | 固定样本及独立留出集，记录数据集指纹。程序先检查，评委不能消除规则失败。质量、已评、未评和任务完成分开统计。[样本加载](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/quality.py#L217-L226) · [评分](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/quality.py#L365-L418) · [分母](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/quality.py#L169-L179) | 线上显示证据和待处理项，离线用带人工标注的样本比较版本。模型超时不得计作质量通过。 |
| 成本和偏差 | 结构化调用最多两次尝试，角色共用当前模型配置。测试设计修订会再次生成和评审。专用功能评测中的评委是独立请求，不能据此认定换了独立模型。[模型调用](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/agents/smart.py#L60-L88) · [配置与评委](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/quality.py#L356-L360) | 记录模型、提示词版本、调用次数。上线前优先用人工标注和规则校准，同模型复核只作辅助。 |

**回归样例**　仓库 [主样本](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/docs/evaluation/spec2qa-v23-dataset.json) 有 13 条，[留出样本](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/docs/evaluation/spec2qa-v23-fix-holdout.json) 有 3 条。可参考其故意替换证据、用漂亮文字掩盖断言缺失、拒绝任务与未评测分开统计的测试方法。[质量反例](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/tests/test_quality_v23.py#L67-L134) · [边界反例](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/tests/test_qa.py#L75-L154)

**迁移限制**　[评分分支](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/quality.py#L110-L135) 中部分边界值专为演示数据设计。当前项目需从确认规则读取范围，不能硬编码特定业务值。执行计划还依赖目标页面和确认状态，[执行入口](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/backend/agentflow/qa_runs.py#L131-L154) 不适合直接替换现有人工作业。

## 3. AITestCraft · 按需运行，明确哪些阶段没完成

**调用链**　API 服务调用 `taskexecution`，构建节点并由 `_run_workflow` 选择正常或断点恢复路径。正常路径依次做需求解析、测试点提取、可选的模块聚合、生成、评审、覆盖分析、条件补缺。[API 调度](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/api/services/task_service.py#L70-L149) · [正常路径](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/taskexecution.py#L102-L132) · [节点定义](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/workflow_builders.py#L166-L198)

- **对上轮调研的修正**　第三个节点为 `aggregator`。默认解析出超过 3 个模块才会在正常路径并行提取并汇总。跨模块去重写在[聚合提示词](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/skills/aitestcraft-module-aggregator/SKILL.md#L13-L25)中。独立的去重角色虽然配置了，但本流程未固定调用。[配置](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/config/config.py#L56-L87) · [节点顺序测试](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/tests/test_core.py#L195-L206)
- **上下文传递风险**　小文档标准路径生成用例会读取 `testpoint`，评审与覆盖构建器却只从 `grouped_testpoints` 或 `unique_testpoints` 取测试点。静态路径下该段可能为空，需求和用例仍会传入。建议各阶段都读取同一份有类型的测试点集合，并验证输入 ID 集合。[输入构建](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/workflow_builders.py#L37-L70) · [输出键](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/workflow_builders.py#L172-L182)
- **补缺触发**　评审与覆盖分别使用 [评审提示词](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/skills/aitestcraft-testcase-reviewer/SKILL.md#L13-L36) 和 [覆盖提示词](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/skills/aitestcraft-testcase-coverage/SKILL.md#L13-L46)。条件函数正则匹配 Markdown 风险和列表，补缺提示要求返回合并后的整批用例。生成的旧内容可能被改写，且会再次消耗输出 Token。改为按服务端核准的缺口 ID 返回增量。[条件判断](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/workflow_builders.py#L93-L119) · [合并要求](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/skills/aitestcraft-gap-filler/SKILL.md#L13-L46) · [条件测试](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/tests/test_core.py#L208-L240)
- **异常与恢复**　并行模块失败后可记空结果并将整节点标为完成。Markdown 空响应也有默认占位内容。补缺报错可回退到原用例。可复用已成功产物，但要记录遗漏的范围，禁止把空结果解释成没有缺陷。[并行结束](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/parallel_workflow.py#L80-L118) · [空输出](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/node.py#L128-L145) · [结果选择](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/taskexecution.py#L215-L234)
- **成本**　评审与覆盖可单独配置模型，按节点累计 Token 并支持断点还原。现项目首版只复用分阶段计量和输入指纹，先不增加服务商配置。[角色构建](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/agents/base.py#L15-L43) · [计量](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/context.py#L69-L155) · [恢复](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/core/checkpoint_workflow.py#L27-L84)

按正常路径且每个模型节点只请求一次估算，小文档有 5 个基础模型节点，补缺再加 1 个。超过阈值时，若有 M 个模块，则为 M+5 个，补缺另算。它是静态工作量估算，框架内部调用、重试及解析额外成本均未实测。

## 4. TestCaseDesign · 五维检查和人工修订

[四阶段编排](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/.claude/skills/testcase-pipeline/SKILL.md#L32-L58) 由 Claude Code Skills 驱动，依次产出解析稿、用例 JSON、评审稿与修订版，最后发布。需要区分由宿主模型执行的文字约定和 Python 代码实际检查的内容。

| 关注点 | 核对结果 | 借鉴方式 |
| --- | --- | --- |
| 需求与模块 | [生成流程](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/.claude/skills/gen-testcases/SKILL.md#L34-L56) 先按模块提取测试点，再跨模块合并，保留关联模块。[数据结构](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/lib/schema.py#L22-L56) 检查核心字段、步骤编号，需求关联为文本。 | 保留跨模块标签。复用本地步骤与预期数组，关系用稳定 ID，并保留角色和前提差异。 |
| 评分 | [评审提示](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/.claude/skills/review-testcases/SKILL.md#L23-L69) 定义覆盖、准确、完整、边界、异常五项及权重，提出轻微修订与重大问题分流。[评分结构](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/lib/schema.py#L73-L111) 接收整体分数和等级，[写入脚本](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/scripts/write_review.py#L100-L117) 验证结构并渲染，未重新计算加权总分。 | 服务端重算每一项分子和分母，无适用项显示「不适用」。不以改动字数衡量风险，删掉一个“不”就可能改变预期。 |
| 可运行性 | [评审说明](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/.claude/skills/review-testcases/SKILL.md#L99-L104) 示范目录加两个文件，[实际 CLI](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/scripts/write_review.py#L120-L129) 接收目录和一个 payload。恢复检查[只看依赖文件是否存在](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/lib/pipeline_io.py#L92-L105)。 | 用接口契约测试锁定参数。恢复时检查任务、修订、证据、模型与提示词版本。 |
| 飞书 | [入口](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/scripts/parse_prd.py#L359-L381) 解析 Wiki 后，[块读取](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/scripts/parse_prd.py#L117-L126) 只支持 docx。图片进入[占位符和索引流程](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/scripts/parse_prd.py#L236-L252)。[发布](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/scripts/push_feishu.py#L276-L311) 创建 docx 并逐模块写入。 | 更正上次依据 README 给出的旧版 docs 支持范围。保留工作台现有图片、画板和 Mindnote 节点回读，避免产物类型退化。 |

在该提交中未找到独立的 `tests/` 自动化用例集。五维评分与轻量修订需要另做标注验证，不能把说明里的分值当成实测准确率。

## 5. 直接复用本仓库的代码

| V1.5.0 入口 | 已解决的问题 | V1.6.0 要补的部分 |
| --- | --- | --- |
| [评审与证据降级](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/review.js#L93-L118) · [图像观察](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/visual.js#L130-L151) | 无引文降级，图像带位置和识别范围 | 引文增加块 ID，规则和问题分开，缺图不得暗示已覆盖。 |
| [任务执行](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/server.js#L299-L345) · [自动衔接](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/server.js#L182-L203) | 复用评审快照，准备项目记忆，生成与发布 | 生成前插入测试点，生成后插入检查。自动流转统一检查澄清和未审核项。 |
| [需求基线和关联](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/quality.js#L16-L33) · [继承](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/quality.js#L127-L148) | 人工确认、关联、采纳后计入覆盖 | 默认候选来自已有问题或用例引文。已确认需求传入模型时缺 ID，同引文多个规则不可一并认定覆盖。 |
| [上下文校验](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/learning.js#L111-L121) · [复用与去重](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/learning.js#L294-L342) | 历史复用最多 40 条，总用例上限 80 条 | 抽取可共享的精确去重函数，补缺时保留原 ID 和手工编辑。相似项只提示。 |
| [审核事务](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/server.js#L205-L232) · [用例编辑](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/desk.js#L19-L87) | 审核和知识入库、撤销、草稿编号 | 补缺不冒充人工新增。建议应用留前后差异，草稿删除和重审使映射失效。 |
| [执行快照](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/quality.js#L150-L157) · [汇总](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/release.js#L10-L50) · [思维笔记写入](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/qa-workflows.js#L194-L219) | 只将采纳项纳入执行计划，按源与需求去重，发布回读 | 新增设计指标单列。历史执行结果、发布批次和旧版本覆盖率保留。 |
| [模型接口](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/integrations.js#L78-L103) · [费用](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/usage.js#L11-L36) · [恢复](https://github.com/wan88888/qa-requirement-agent/blob/a9afcb4bead7580569ffefff2f2b89cd9de92c3a/src/store.js#L55-L66) | 模型适配、尝试计量、中断标记 | 按阶段标记请求，限制次数，未能计价时显示未知。注意内置特定 Gemini 费率的时间条件，禁止拿过期估值作硬预算。 |

## 6. 许可证与引入清单

| 仓库 | 实际文件 | 本轮决定 |
| --- | --- | --- |
| Spec2QA | [Apache-2.0](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/LICENSE)、[NOTICE](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/NOTICE)、[第三方说明](https://github.com/TCL666L/Spec2QA/blob/fb6829e2388a5379b5130d83f3fd9fb23fabb4f8/THIRD_PARTY_NOTICES.md) | 只参考机制。以后如移植具体文件，先逐文件核对来源、许可、修改标记及需保留的声明。 |
| AITestCraft | [README 声明 MIT](https://github.com/liwanlei/AITestCraft/blob/7d8c1bf3daa35bedffb7fcc20840420586ffc2af/README.md#L332-L334)，该提交未检出独立 LICENSE，仓库元数据也未识别 SPDX。 | 先独立实现逻辑。直接分发其代码或提示词前核实完整许可文本和版权归属。配置及数据库文件不进入本仓库。 |
| TestCaseDesign | [MIT](https://github.com/dazhuang778/TestCaseDesign/blob/ffd11a0130ffd88d155f87130c99b0d6a793a658/LICENSE) | 参考五维检查和修订字段。如实际引入代码或提示词，保留相关版权和许可声明。 |

本轮没有复制第三方源码、提示词、测试数据或运行配置，没有引入 Python 服务、LangGraph 或新的 npm 依赖。后续开发优先复用上表中的本地实现。
