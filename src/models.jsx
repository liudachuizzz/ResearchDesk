import React, { useEffect, useRef, useState } from "react";
import {
  Plus,
  RefreshCw,
  ChevronDown,
  KeyRound,
  Trash2,
  LogIn,
  Check,
  UserRoundCog,
  Server,
  ArrowLeft,
} from "lucide-react";
import {
  api,
  useDesk,
  Modal,
  Field,
  Select,
  Button,
  Note,
  useConfirm,
} from "./base";

import { effortKey, effortNames, effortOptions } from "./modelRoute";

function ReasoningPicker({ options, value, change, disabled, incompatible }) {
  const { known, levels, defaultLabel } = options;
  const basic = ["low", "medium", "high"];
  const more = levels.filter((v) => !basic.includes(v));
  return (
    <div className="effort-picker">
      <b>推理强度</b>
      <div role="group" aria-label="推理强度" className="effort-levels">
        {["", ...levels.filter((v) => basic.includes(v))].map((level) => (
          <button
            type="button"
            key={level}
            disabled={disabled}
            aria-pressed={value === level}
            onClick={() => change(level)}
          >
            {level ? effortNames[level] : defaultLabel}
          </button>
        ))}
        {more.length > 0 && (
          <select
            aria-label="更多推理强度"
            disabled={disabled}
            value={more.includes(value) ? value : ""}
            onChange={(e) => change(e.target.value)}
          >
            <option disabled value="">
              更多
            </option>
            {more.map((v) => (
              <option key={v} value={v}>
                {effortNames[v]}
              </option>
            ))}
          </select>
        )}
      </div>
      {incompatible ? (
        <small role="alert">已保存的档位不可用，请重新选择。</small>
      ) : !levels.length ? (
        <small>此模型仅支持默认强度。</small>
      ) : !known ? (
        <small>尚未确认模型支持的档位。选「默认」时不发送强度参数。</small>
      ) : (
        <small>强度越高，通常耗时越长。按账号和模型分别记忆。</small>
      )}
    </div>
  );
}

export function ModelButton({ compact = false }) {
  const { provider, shortModel, effortLabel, show, t } = useDesk();
  return (
    <Button
      className={"model-button" + (compact ? " compact-model" : "")}
      icon={UserRoundCog}
      title={t("切换账号与模型", "Choose account and model") + " · " + provider}
      onClick={() => show("models")}
    >
      <span>{compact ? shortModel : provider}</span>
      {compact && effortLabel && <b className="effort-tag">{effortLabel}</b>}
      <ChevronDown size={13} />
    </Button>
  );
}

const services = {
  codex: "Codex · ChatGPT 登录",
  compatible: "OpenAI 兼容接口",
};
const blank = {
  kind: "compatible",
  name: "",
  base: "",
  model: "",
  token: "",
  remember: false,
  noKey: false,
};

export function ModelSettings({ close }) {
  const { ui, state, save, route, notify, setProfiles, t } = useDesk(),
    confirm = useConfirm();
  const [list, setList] = useState(state.profiles || []),
    [windows, setWindows] = useState(false),
    [hasCLI, setCLI] = useState(state.codex !== false);
  const [key, pick] = useState(route.account),
    [kind, service] = useState(list.find((a) => a.id === key)?.kind || "codex");
  const [choices, setChoices] = useState(ui.ai?.models || {}),
    [efforts, setEfforts] = useState(ui.ai?.efforts || {}),
    [available, record] = useState({}),
    [error, report] = useState(""),
    [pending, busy] = useState(""),
    [auth, logging] = useState("");
  const [form, edit] = useState(null),
    alive = useRef(true);
  const account = list.find((a) => a.id === key),
    options = list.filter((a) => a.kind === kind);
  const model = choices[key] ?? account?.model ?? "",
    data = available[key],
    slot = effortKey(key, model),
    effort = efforts[slot] || "",
    levels = effortOptions(data, model, kind),
    incompatible = !!effort && !levels.levels.includes(effort);
  const setModel = (v) => setChoices((m) => ({ ...m, [key]: v }));
  const update = (name, v) => edit((old) => ({ ...old, [name]: v }));
  const refresh = async () => {
    const res = await api("accounts");
    if (alive.current) {
      setWindows(res.windows);
      setCLI(res.cli);
      setList(res.profiles);
      setProfiles(res.profiles);
    }
  };
  const perform = async (action, fn) => {
    report("");
    busy(action);
    try {
      await fn();
    } catch (e) {
      report(e.message);
    } finally {
      busy("");
    }
  };
  const load = async (id) => {
    const result = await api("accounts/" + id + "/models", {});
    if (alive.current) record((d) => ({ ...d, [id]: result }));
  };
  const select = (id, type = kind) => {
    pick(id);
    service(type);
    edit(null);
    report("");
  };
  useEffect(() => {
    alive.current = true;
    refresh().catch((e) => report(e.message));
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (
      account?.kind === "codex" &&
      !data &&
      !form &&
      hasCLI &&
      !pending &&
      !auth
    ) {
      perform("models", () => load(key));
    }
  }, [key, form?.kind]);
  useEffect(() => {
    if (!auth) return;
    let active = true;
    let timer;
    const poll = async () => {
      try {
        const info = await api("accounts/" + auth + "/login");
        if (!active) return;
        if (info.pending) {
          timer = setTimeout(poll, 1600);
          return;
        }
        logging("");
        if (info.loggedIn) await perform("models", () => load(auth));
        else report("登录未完成。可在系统浏览器重试，或检查 Codex CLI。");
      } catch (e) {
        if (active) {
          logging("");
          report(e.message);
        }
      }
    };
    timer = setTimeout(poll, 1400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [auth]);
  const saveForm = () =>
    perform("profile", async () => {
      const card = await api(
        form.id ? "accounts/" + form.id + "/key" : "accounts",
        form.id
          ? { token: form.token, remember: form.remember, noKey: form.noKey }
          : form,
      );
      await refresh();
      record((d) => ({ ...d, [card.id]: null }));
      select(card.id, card.kind);
      if (card.kind === "compatible") await load(card.id);
    });
  const disabled = !!pending || !!auth;
  return (
    <Modal title={t("AI 账号与模型", "AI accounts and models")} close={close}>
      {form ? (
        <>
          <div className="row">
            <Button
              icon={ArrowLeft}
              onClick={() => {
                edit(null);
                report("");
              }}
              disabled={disabled}
            >
              返回
            </Button>
            <b>{form.id ? "更新密钥 · " + form.name : "添加账号"}</b>
          </div>
          {!form.id && (
            <>
              <Field name="服务类型">
                <Select
                  items={services}
                  value={form.kind}
                  onChange={(v) => edit({ ...blank, kind: v, name: form.name })}
                />
              </Field>
              <Field name="账号名称" hint="只用于本机识别，请勿在这里填密钥">
                <input
                  placeholder="例如 实验室 / 个人"
                  value={form.name}
                  maxLength={50}
                  onChange={(e) => update("name", e.target.value)}
                />
              </Field>
            </>
          )}
          {form.kind === "compatible" ? (
            <>
              {form.id ? (
                <small>{form.base}</small>
              ) : (
                <>
                  <Field
                    name="API 根地址"
                    hint="支持 /models 和 /chat/completions，添加后将请求模型列表"
                  >
                    <input
                      placeholder="https://api.openai.com/v1"
                      value={form.base}
                      autoComplete="off"
                      onChange={(e) => update("base", e.target.value)}
                    />
                  </Field>
                  <Field name="默认模型 ID（可稍后选择）">
                    <input
                      value={form.model}
                      onChange={(e) => update("model", e.target.value)}
                      placeholder="填写服务商的模型标识"
                    />
                  </Field>
                </>
              )}
              <Field
                name="API 密钥"
                hint="提交后不会再次显示。密钥只发送给此账号保存的服务地址。"
              >
                <input
                  type="password"
                  autoComplete="new-password"
                  value={form.token}
                  placeholder="本地无密钥服务可留空"
                  onChange={(e) => update("token", e.target.value)}
                />
              </Field>
              {form.token ? (
                windows ? (
                  <label className="row option-check">
                    <input
                      type="checkbox"
                      checked={form.remember}
                      onChange={(e) => update("remember", e.target.checked)}
                    />
                    由 Windows 当前用户加密保存
                  </label>
                ) : null
              ) : (
                <label className="row option-check">
                  <input
                    type="checkbox"
                    checked={form.noKey}
                    onChange={(e) => update("noKey", e.target.checked)}
                  />
                  此接口无需密钥
                </label>
              )}
              {!!form.token && !form.remember && (
                <small>本次密钥仅保存在服务内存，重启后需要重新输入。</small>
              )}
            </>
          ) : (
            <Note>
              创建独立的 Codex
              登录目录。添加后点击「浏览器登录」，在官方页面选择账号。本机默认登录保持不变。
            </Note>
          )}
          <Button
            icon={Plus}
            busy={pending === "profile"}
            className="primary"
            disabled={
              disabled ||
              !form.name.trim() ||
              (form.kind === "compatible" && !form.base.trim())
            }
            onClick={saveForm}
          >
            {form.id ? "更新并读取模型" : "添加账号"}
          </Button>
        </>
      ) : (
        <>
          <Field name="服务类型">
            <Select
              items={services}
              value={kind}
              disabled={disabled}
              onChange={(v) =>
                select(list.find((a) => a.kind === v)?.id || "", v)
              }
            />
          </Field>
          <div className="account-pick">
            {options.length > 0 ? (
              <Field name="使用账号">
                <select
                  value={key}
                  disabled={disabled}
                  onChange={(e) => select(e.target.value)}
                >
                  {!account && <option value="">请选择账号</option>}
                  {options.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.locked ? " · 需更新密钥" : ""}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <small>尚未添加该服务的账号</small>
            )}
            <Button
              icon={Plus}
              className="outline"
              disabled={disabled}
              onClick={() => {
                edit({ ...blank, kind });
                report("");
              }}
            >
              添加账号
            </Button>
          </div>
          {account && (
            <>
              <div className="account-meta">
                <div>
                  <Server size={15} />
                  <span>
                    {kind === "codex"
                      ? data?.identity
                        ? "已登录 · " + data.identity
                        : account.fixed
                          ? "使用本机 Codex 登录"
                          : "独立 Codex 登录"
                      : account.base}
                  </span>
                </div>
                <div className="row wrap">
                  {account.kind === "codex" &&
                    !account.fixed &&
                    !data?.identity && (
                      <Button
                        icon={LogIn}
                        disabled={disabled}
                        onClick={() =>
                          perform("login", async () => {
                            await api("accounts/" + key + "/login", {});
                            logging(key);
                          })
                        }
                      >
                        {auth ? "等待浏览器登录…" : "浏览器登录"}
                      </Button>
                    )}
                  {kind === "compatible" && !account.fixed && (
                    <Button
                      icon={KeyRound}
                      disabled={disabled}
                      onClick={() => {
                        edit({
                          ...account,
                          token: "",
                          remember: account.storage === "windows",
                        });
                        report("");
                      }}
                    >
                      更新密钥
                    </Button>
                  )}
                  {!account.fixed && (
                    <Button
                      className="danger"
                      icon={Trash2}
                      disabled={disabled || route.account === key}
                      title={
                        route.account === key ? "先切换到其他账号" : "移除账号"
                      }
                      onClick={() =>
                        perform("remove", async () => {
                          if (
                            !(await confirm(
                              "移除「" + account.name + "」",
                              "将删除此账号在本机的独立登录目录或密钥。已保存的论文、译文和笔记会保留。",
                              "移除",
                            ))
                          )
                            return;
                          await api("accounts/" + key, undefined, "DELETE");
                          await refresh();
                          select(options.find((a) => a.id !== key)?.id || "");
                        })
                      }
                    >
                      移除
                    </Button>
                  )}
                </div>
              </div>
              {!hasCLI && kind === "codex" && (
                <Note>未检测到 Codex CLI。可选择兼容接口。</Note>
              )}
              <div className="row wrap">
                <b>可用模型</b>
                <span className="spacer" />
                <Button
                  icon={RefreshCw}
                  busy={pending === "models"}
                  disabled={disabled || account.locked}
                  onClick={() => perform("models", () => load(key))}
                >
                  {data ? "刷新列表" : "读取模型"}
                </Button>
              </div>
              {data?.models?.length > 0 && (
                <select
                  aria-label="可用模型"
                  value={data.models.some((m) => m.id === model) ? model : ""}
                  disabled={disabled}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="">
                    {kind === "codex" ? "Codex 默认" : "请选择或手动输入"}
                  </option>
                  {data.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                      {m.default ? " · 默认" : ""}
                    </option>
                  ))}
                </select>
              )}
              <ReasoningPicker
                options={levels}
                value={effort}
                disabled={disabled}
                incompatible={incompatible}
                change={(value) =>
                  setEfforts((prev) => ({ ...prev, [slot]: value }))
                }
              />
              {levels.vision === false && (
                <small>此模型仅接收文字。插图会在本机识别。</small>
              )}
              <details
                className="manual-model"
                open={
                  !data?.models?.length ||
                  (!!model && !data.models.some((m) => m.id === model))
                }
              >
                <summary>手动输入模型 ID</summary>
                <Field
                  name="模型 ID"
                  hint={
                    kind === "codex"
                      ? "留空跟随 Codex 默认模型。指定后请求会固定使用该模型。"
                      : "列表不可用时可手动输入支持聊天的模型 ID。"
                  }
                >
                  <input
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={
                      kind === "codex" ? "Codex 默认" : "填写模型 ID"
                    }
                  />
                </Field>
              </details>
              <small>
                用于翻译、助手、图谱建议、复现提取和改码。已提交的请求和独立版式服务不受影响。
              </small>
              <Button
                className="primary"
                icon={Check}
                busy={pending === "save"}
                disabled={
                  disabled ||
                  incompatible ||
                  account.locked ||
                  (kind === "compatible" && !model.trim()) ||
                  (kind === "codex" && !hasCLI)
                }
                onClick={() =>
                  perform("save", async () => {
                    if (
                      model.trim() &&
                      !/^[\p{L}\d_][\p{L}\d_.:/+@-]{0,199}$/u.test(model.trim())
                    )
                      throw Error("请检查模型 ID");
                    if (
                      kind === "codex" &&
                      !data &&
                      !(await api("accounts/" + key + "/login")).loggedIn
                    )
                      throw Error("请先登录该账号");
                    if (
                      await save("ai", {
                        account: key,
                        ...(levels.vision === false ||
                        (levels.vision == null && ui.ai?.textOnly === slot)
                          ? { textOnly: slot }
                          : {}),
                        models: { ...choices, [key]: model.trim() },
                        efforts: Object.fromEntries(
                          Object.entries(efforts).filter(([, v]) => v),
                        ),
                      })
                    ) {
                      notify(
                        "已切换至 " +
                          account.name +
                          " · " +
                          (model.trim() || "Codex 默认") +
                          (effort ? " · 推理" + effortNames[effort] : ""),
                      );
                      close();
                    } else report("未能保存选择，请重试");
                  })
                }
              >
                应用账号与模型
              </Button>
            </>
          )}
        </>
      )}
      {error && <Note>{error}</Note>}
    </Modal>
  );
}
