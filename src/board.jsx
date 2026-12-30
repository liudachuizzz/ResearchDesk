import { tr as localize } from "./labels";
import React, { useEffect, useState, useRef } from "react";
import {
  Button,
  api,
  useDesk,
  Header,
  download,
  Select,
  Modal,
  Field,
  uid,
} from "./base";
import { Download, Plus } from "lucide-react";
import "@excalidraw/excalidraw/index.css";
window.EXCALIDRAW_ASSET_PATH = "/";
const drawing = import("@excalidraw/excalidraw");
function Surface({ name }) {
  const { ui, save, notify, loadDocument } = useDesk();
  const [setup, set] = useState(null),
    finger = useRef("");
  useEffect(() => {
    let live = true;
    Promise.all([drawing, loadDocument("board_" + name)])
      .then(([m, doc]) => {
        if (live) set({ Canvas: m.Excalidraw, doc });
      })
      .catch((e) => notify(e.message));
    return () => {
      live = false;
    };
  }, [name]);
  const change = (elements, state, files) => {
    const hash =
      elements.map((e) => e.id + ":" + e.version).join("/") +
      Object.keys(files).length;
    if (hash === finger.current) return;
    finger.current = hash;
    const scene = {
      elements,
      files,
      appState: {
        viewBackgroundColor: state.viewBackgroundColor,
        scrollX: state.scrollX,
        scrollY: state.scrollY,
        zoom: state.zoom,
      },
    };
    save("board_" + name, scene, true);
  };
  return (
    <div className="board grow">
      {setup && (
        <setup.Canvas
          theme={ui.theme || "light"}
          initialData={setup.doc || {}}
          onChange={change}
          langCode={ui.lang === "en" ? "en" : "zh-CN"}
          UIOptions={{
            canvasActions: {
              export: { saveFileToDisk: true },
              loadScene: true,
            },
          }}
        />
      )}
    </div>
  );
}
export default function Board() {
  const { pid, ui, save, t } = useDesk(),
    key = "boards_" + pid,
    boards = ui[key] || [{ id: pid, name: "课题白板" }],
    [id, set] = useState(boards[0].id),
    [name, edit] = useState(null);
  return (
    <div className="column fill">
      <div className="toolbar row">
        <b>{t("白板", "Whiteboard")}</b>
        <Select
          items={Object.fromEntries(boards.map((v) => [v.id, v.name]))}
          value={id}
          onChange={set}
        />
        <Button icon={Plus} onClick={() => edit("")}>
          {localize("新白板")}
        </Button>
        <span className="spacer" />
        <small className="board-hint">
          {localize("支持粘贴截图、自由手绘和图形连线")}
        </small>
      </div>
      <Surface key={id} name={id} />
      {name !== null && (
        <Modal title={localize("新建白板")} close={() => edit(null)}>
          <input
            value={name}
            placeholder={localize("白板名称")}
            onChange={(e) => edit(e.target.value)}
          />
          <Button
            className="primary"
            disabled={!name.trim()}
            onClick={() => {
              const id = uid();
              save(key, [...boards, { name, id }]);
              set(id);
              edit(null);
            }}
          >
            {localize("新建")}
          </Button>
        </Modal>
      )}
    </div>
  );
}
