import { tr as localize } from "./labels";
import React, { useState } from "react";
import {
  useDesk,
  Button,
  Action,
  Field,
  Header,
  Modal,
  Empty,
  Select,
  uid,
  useConfirm,
} from "./base";
import { Lightbulb, Plus, BookOpen, PenLine, Sparkles } from "lucide-react";
import { RichNote } from "./notebook";
export default function Ideas() {
  const { ui, pid, papers, save, open, ask, go, t } = useDesk(),
    key = "ideas_" + pid,
    list = ui[key] || [],
    [draft, edit] = useState(null),
    confirm = useConfirm();
  const states = [
      "萌芽",
      "调研",
      "方案设计",
      "实验验证",
      "整理论文",
      "搁置",
      "验证失败",
    ],
    [filter, show] = useState("");
  const add = () =>
    edit({ id: uid(), title: "", text: "", papers: [], status: "萌芽" });
  const visible = list.filter((i) => !filter || filter === i.status);
  return (
    <div className="page scroll">
      <Header
        title={t("想法库", "Ideas")}
        sub={localize("保留灵感来源、研究假设和验证过程")}
      >
        <Select
          value={filter}
          items={{
            "": "全部阶段",
            ...Object.fromEntries(states.map((s) => [s, s])),
          }}
          onChange={show}
        />
        <Button icon={Plus} className="primary" onClick={add}>
          {localize("新建想法")}
        </Button>
      </Header>
      {!visible.length && (
        <Empty title={localize("记下一个值得验证的问题")} icon={Lightbulb}>
          <small>在论文中选中原文，可以把出处一起带到这里。</small>
          <Button className="outline" onClick={add}>
            {localize("写下想法")}
          </Button>
        </Empty>
      )}
      <div className="cards">
        {visible.map((i) => (
          <article key={i.id} className="panel pad">
            <div className="row">
              <span className="chip col1">{i.status}</span>
              <span className="spacer" />
              <Button
                icon={PenLine}
                title={localize("编辑")}
                onClick={() => edit(i)}
              />
            </div>
            <h2>{i.title}</h2>
            <p>{i.text}</p>
            {papers
              .filter((p) => i.papers.includes(p.id))
              .map((p) => (
                <Button
                  icon={BookOpen}
                  key={p.id}
                  onClick={() => open(p, i.papers[0] === p.id ? i.page : 1)}
                >
                  {p.name} {i.page && i.papers[0] === p.id ? "P." + i.page : ""}
                </Button>
              ))}
            <div className="row">
              <Button
                onClick={() => {
                  save("designidea_" + pid, i.id);
                  go("design");
                }}
              >
                {localize("关联模型设计 ↗")}
              </Button>
              <Button
                icon={Sparkles}
                onClick={() => ask(i.title + "\n" + i.text)}
              >
                {localize("讨论")}
              </Button>
            </div>
          </article>
        ))}
      </div>
      {draft && (
        <Modal title={localize("研究想法")} close={() => edit(null)} wide>
          <Field name={localize("标题")}>
            <input
              value={draft.title}
              onChange={(e) => edit({ ...draft, title: e.target.value })}
            />
          </Field>
          <Field name={localize("阶段")}>
            <Select
              items={Object.fromEntries(states.map((s) => [s, s]))}
              value={draft.status}
              onChange={(status) => edit({ ...draft, status })}
            />
          </Field>
          <Field name={localize("原始想法与引文")}>
            <textarea
              rows={4}
              value={draft.text}
              onChange={(e) => edit({ ...draft, text: e.target.value })}
            />
          </Field>
          <small>{localize("关联论文")}</small>
          <div className="row wrap">
            {papers.map((p) => (
              <Button
                key={p.id}
                className={draft.papers.includes(p.id) ? "active" : "outline"}
                onClick={() =>
                  edit({
                    ...draft,
                    papers: draft.papers.includes(p.id)
                      ? draft.papers.filter((a) => a !== p.id)
                      : [...draft.papers, p.id],
                  })
                }
              >
                {p.name}
              </Button>
            ))}
          </div>
          <RichNote
            name={"idea_" + draft.id}
            placeholder="预期创新、类似工作、实验结果、失败原因和草图…"
          />
          <div className="row end">
            <Button
              className="primary"
              disabled={!draft.title.trim()}
              onClick={() => {
                save(key, [draft, ...list.filter((i) => i.id !== draft.id)]);
                edit(null);
              }}
            >
              {localize("保存想法")}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
