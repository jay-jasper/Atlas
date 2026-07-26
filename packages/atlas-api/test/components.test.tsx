import React from "react";
import { describe, expect, it } from "vitest";
import { Action, ActionPanel, Form, List, render } from "../src/index.js";
import type { UiNode } from "@atlas/react-renderer";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("components", () => {
  it("renders a searchable list with an action", () => {
    let tree: UiNode | undefined;
    let query = "";
    const root = render(<List id="search-list" searchBarPlaceholder="Search" onSearchTextChange={(value) => { query = value; }}><List.Item id="one" title="One" actions={<ActionPanel><Action id="copy" title="Copy" /></ActionPanel>} /></List>, {
      open(node) { tree = node; }, patch() {}, close() {},
    });
    expect(tree?.kind).toBe("list");
    expect(tree?.children?.[0]?.id).toBe("one");
    root.dispatch({ kind: "text-changed", id: "search-list", value: "query" });
    expect(query).toBe("query");
    root.unmount();
  });

  it("renders a native dropdown", () => {
    let tree: UiNode | undefined;
    const root = render(
      <Form.Dropdown
        id="provider"
        value="chatgpt"
        options={[
          { value: "chatgpt", title: "ChatGPT" },
          { value: "claude", title: "Claude", disabled: true },
        ]}
        onChange={() => {}}
      />,
      {
        open(node) { tree = node; },
        patch() {},
        close() {},
      },
    );
    expect(tree).toEqual({
      kind: "dropdown",
      id: "provider",
      value: "chatgpt",
      options: [
        { value: "chatgpt", title: "ChatGPT" },
        { value: "claude", title: "Claude", disabled: true },
      ],
    });
    root.unmount();
  });
});
