# Prior art: open-source projects Orion learns from

Ideas taken from other projects, with their source and licence (D-043). Licences were read from each project's LICENSE file on 2026-12-19. The full survey, with the ideas not adopted and why, is ollie's doc "Ideas for Orion from open-source investing projects" (https://claude.ai/artifact/NeZxEqEqP8FbvD9wTijNZ6).

Rule: ideas may come from anywhere; code only from MIT, BSD or Apache-2.0 projects, credited in `THIRD_PARTY_NOTICES.md`. No code has been copied so far.

| Orion feature | Learned from | Licence | Taken |
| --- | --- | --- | --- |
| Research playbooks per company type (#237) | [TradingAgents](https://github.com/TauricResearch/TradingAgents) (skills as Markdown), [FinRobot](https://github.com/AI4Finance-Foundation/FinRobot) (analyst playbooks) | Apache-2.0 | Idea |
| Policy limits as pass/fail rules (#236) | [Ghostfolio](https://github.com/ghostfolio/ghostfolio) X-ray rules | AGPL-3.0 | Idea only |
| Bull, bear and judge rounds (#235) | TradingAgents ([paper](https://arxiv.org/abs/2412.20138)), FinRobot debate agents | Apache-2.0 | Idea |
| Claude-checked claim verdicts (#238) | [Loki](https://github.com/Libr-AI/OpenFactVerification), [FActScore](https://github.com/shmsw25/FActScore), [STORM](https://github.com/stanford-oval/storm) | MIT | Idea |
| ASIC short positions (#199) | [asxshorts](https://github.com/myagents/asxshorts) | MIT | Idea; ASIC data is CC BY 4.0 |
| SEC Form 4 and 8-K events (#199) | [edgartools](https://github.com/dgunning/edgartools) | MIT | Idea |

Approved by ollie 2026-12-24 and built: audit of research figures (#239, FinRobot), weighted classifications (#240, [Portfolio Performance](https://github.com/portfolio-performance/portfolio), EPL-1.0, idea only), SEC Financial Statement Data Sets (#241, [secfsdstools](https://github.com/HansjoergW/sec-fincancial-statement-data-set), Apache-2.0, idea only), median of three forecasts (#242, [Metaculus forecasting-tools](https://github.com/Metaculus/forecasting-tools), MIT, method only).
