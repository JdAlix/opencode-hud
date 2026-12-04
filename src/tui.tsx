/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui";
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";

import { type CodexUsage, codexUsageText, loadCodexUsage } from "./codex-usage.js";
import {
  compactionWarning,
  contextInfo,
  elapsedTime,
  formatTokens,
  gitSummary,
  modelRef,
  recentToolFailure,
  toolActivity,
} from "./hud-format.js";
import { type HudOptions, hudOptions } from "./hud-options.js";

type Session = NonNullable<ReturnType<Plugin.Context["data"]["session"]["get"]>>;
type ModelRef = NonNullable<Session["model"]>;

type GitStatusProps = {
  readonly branch?: string;
  readonly context: Plugin.Context;
};

type ToolActivityProps = {
  readonly messages: ReturnType<Plugin.Context["data"]["session"]["message"]["list"]>;
  readonly context: Plugin.Context;
};

type SessionMessage = ToolActivityProps["messages"][number];
type ShellMessage = Extract<SessionMessage, { readonly type: "shell" }>;

type AgentActivityProps = {
  readonly context: Plugin.Context;
  readonly now: number;
  readonly sessionID: string;
};

type HudProps = {
  readonly context: Plugin.Context;
  readonly options: HudOptions;
  readonly sessionID: () => string | undefined;
};

const TOOL_HISTORY_MESSAGE_LIMIT = 32;
const TOOL_HISTORY_PART_LIMIT = 24;
const CODEX_USAGE_REFRESH_MS = 30 * 60 * 1_000;
const CODEX_USAGE_TIMEOUT_MS = 10 * 1_000;
const CONTEXT_BAR_WIDTH = 10;

function palette(context: Plugin.Context) {
  const theme = context.theme;
  return {
    accent: theme.hue.accent[200],
    error: theme.text.feedback.error.base,
    info: theme.text.feedback.info.base,
    muted: theme.text.muted,
    success: theme.text.feedback.success.base,
    text: theme.text.base,
    warning: theme.text.feedback.warning.base,
  };
}

function contextColor(context: Plugin.Context, percent: number) {
  if (percent >= 85) return context.theme.text.feedback.error.base;
  if (percent >= 70) return context.theme.text.feedback.warning.base;
  return context.theme.text.feedback.success.base;
}

function barSegments(percent: number): { readonly empty: string; readonly filled: string } {
  const safe = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  const filled = Math.round((safe / 100) * CONTEXT_BAR_WIDTH);
  return { filled: "█".repeat(filled), empty: "░".repeat(CONTEXT_BAR_WIDTH - filled) };
}

function modelLabel(context: Plugin.Context, ref: ModelRef | undefined, location: Session["location"]) {
  if (!ref) {
    return undefined;
  }

  const models = context.data.location.model.list(location) ?? [];
  const model = models.find((candidate) => candidate.providerID === ref.providerID && candidate.id === ref.id);
  const name = model?.name?.trim();
  const id = model?.modelID?.trim();
  const chosen = name && name.length <= 24 ? name : id || name || ref.id;

  return chosen.length > 24 ? `${chosen.slice(0, 23)}…` : chosen;
}

function projectName(context: Plugin.Context) {
  const location = context.location;
  if (!location) {
    return undefined;
  }

  const formatted = context.ui.format.path(location.directory);
  if (formatted === "~" || formatted === "/") {
    return formatted;
  }

  const parts = formatted.split(/[/\\]/).filter(Boolean);
  return parts.at(-1) ?? formatted;
}

function GitStatus(props: GitStatusProps) {
  const [files, setFiles] = createSignal<
    readonly { additions: number; deletions: number; status: "added" | "deleted" | "modified" }[]
  >([]);

  onMount(() => {
    let active = true;
    let generation = 0;

    const refresh = async () => {
      const request = generation + 1;
      generation = request;
      const input = vcsInput(props.context);

      try {
        const status = await props.context.client.vcs.status(input);
        if (active && request === generation) {
          setFiles(status.data);
        }
      } catch (error) {
        if (active && request === generation) {
          setFiles([]);
        }
        console.error("OpenCode HUD VCS status failed", error);
      }
    };

    const refreshStatus = () => {
      void refresh();
    };

    refreshStatus();
    const stopFilesystem = props.context.data.on("filesystem.changed", refreshStatus);
    const stopVcs = props.context.data.on("vcs.branch.updated", refreshStatus);

    onCleanup(() => {
      active = false;
      stopFilesystem();
      stopVcs();
    });
  });

  const dirty = () => files().length > 0;
  const summary = () => gitSummary(files());
  const colors = createMemo(() => palette(props.context));

  return (
    <Show when={props.branch || dirty()}>
      <>
        <text flexShrink={1} minWidth={0} truncate wrapMode="none">
          <span fg={colors().accent}>git:(</span>
          <span fg={colors().info}>
            {props.branch ?? ""}
            {dirty() ? "*" : ""}
          </span>
          <span fg={colors().accent}>)</span>
        </text>
        <Show when={summary()}>
          {(value) => (
            <text flexShrink={1} fg={colors().muted} minWidth={0} truncate wrapMode="none">
              {value()}
            </text>
          )}
        </Show>
      </>
    </Show>
  );
}

function ToolActivity(props: ToolActivityProps) {
  const activities = () => toolActivity(recentToolParts(props.messages));
  const colors = createMemo(() => palette(props.context));
  const [hovered, setHovered] = createSignal<string>();
  const isShellTool = (name: string) => /^(bash|shell|sh|zsh|execute|cmd)$/i.test(name);

  return (
    <Show when={activities().length > 0}>
      <box flexDirection="row" flexShrink={1} gap={1} minWidth={0}>
        <For each={activities()}>
          {(activity, index) => (
            <>
              <Show when={index() > 0}>
                <text fg={colors().muted}>|</text>
              </Show>
              <text
                flexShrink={1}
                minWidth={0}
                truncate
                wrapMode="none"
                onMouseUp={
                  isShellTool(activity.name)
                    ? () => void openShellMenu(props.context, props.messages, Date.now())
                    : undefined
                }
                onMouseOver={() => isShellTool(activity.name) && setHovered(activity.name)}
                onMouseOut={() => setHovered(undefined)}
              >
                <span fg={toolColor(props.context, activity.status)}>{toolMark(activity.status)} </span>
                <span fg={hovered() === activity.name ? colors().text : colors().info}>{activity.name}</span>
                <Show when={activity.target}>
                  <span fg={colors().muted}>: {activity.target}</span>
                </Show>
                <Show when={activity.count > 1}>
                  <span fg={colors().muted}> ×{activity.count}</span>
                </Show>
              </text>
            </>
          )}
        </For>
      </box>
    </Show>
  );
}

function ToolFailure(props: ToolActivityProps & { readonly now: number }) {
  const failure = () => recentToolFailure(latestToolParts(props.messages), props.now);
  const colors = createMemo(() => palette(props.context));

  return (
    <Show when={failure()}>
      {(tool) => (
        <text fg={colors().error} wrapMode="none">
          ! {tool().name} failed
        </text>
      )}
    </Show>
  );
}

function recentToolParts(messages: ToolActivityProps["messages"]) {
  const tools = [];
  const firstMessage = Math.max(0, messages.length - TOOL_HISTORY_MESSAGE_LIMIT);

  for (let messageIndex = messages.length - 1; messageIndex >= firstMessage; messageIndex -= 1) {
    const message = messages[messageIndex];
    if (message?.type !== "assistant") {
      continue;
    }

    for (let partIndex = message.content.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = message.content[partIndex];
      if (part?.type === "tool") {
        tools.push(part);
        if (tools.length === TOOL_HISTORY_PART_LIMIT) {
          return tools.reverse();
        }
      }
    }
  }

  return tools.reverse();
}

function latestToolParts(messages: ToolActivityProps["messages"]) {
  const tools = [];

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.type === "user") {
      break;
    }

    if (message?.type === "assistant") {
      tools.unshift(...message.content.filter((part) => part.type === "tool"));
    }
  }

  return tools;
}

function AgentActivity(props: AgentActivityProps) {
  const colors = createMemo(() => palette(props.context));
  const [hovered, setHovered] = createSignal<string>();
  const agents = () =>
    props.context.data.session
      .family(props.sessionID)
      .map((id) => props.context.data.session.get(id))
      .filter(
        (agent): agent is NonNullable<typeof agent> =>
          agent !== undefined && agent.id !== props.sessionID && agent.parentID !== undefined,
      )
      .filter((agent) => props.context.data.session.status(agent.id) === "running")
      .sort((left, right) => right.time.updated - left.time.updated);
  const usage = (agent: ReturnType<typeof agents>[number]) => {
    const info = contextInfo({
      model: agent.model,
      models: props.context.data.location.model.list(agent.location) ?? [],
      messages: props.context.data.session.message.list(agent.id),
    });

    return info === undefined ? undefined : ` · Context ${info.percent}%`;
  };
  const model = (agent: ReturnType<typeof agents>[number]) => modelLabel(props.context, agent.model, agent.location);
  const openAgent = (sessionID: string) => {
    props.context.ui.router.navigate({ type: "session", sessionID });
  };
  const openAgentList = async () => {
    const all = agents();
    const selected = await props.context.ui.dialog.select({
      title: "Subagents",
      options: all.map((agent) => ({
        title: `${agent.agent ?? "subagent"}${agent.title ? `: ${agent.title}` : ""}`,
        value: agent.id,
        description: `${elapsedTime(props.now - agent.time.created)}${usage(agent) ?? ""}`,
      })),
    });

    if (selected) {
      openAgent(selected);
    }
  };
  const shown = () => agents().slice(0, 3);
  const hidden = () => Math.max(0, agents().length - shown().length);

  return (
    <Show when={agents().length > 0}>
      <box flexDirection="column" flexShrink={0} maxWidth="50%" minWidth={0} alignItems="flex-end">
        <For each={shown()}>
          {(agent) => (
            <text
              flexShrink={1}
              minWidth={0}
              truncate
              wrapMode="none"
              onMouseUp={() => openAgent(agent.id)}
              onMouseOver={() => setHovered(agent.id)}
              onMouseOut={() => setHovered(undefined)}
            >
              <span fg={colors().warning}>◐ </span>
              <span fg={hovered() === agent.id ? colors().text : colors().accent}>
                {agent.agent ?? "subagent"}
              </span>
              <Show when={model(agent)}>
                <span fg={colors().muted}> [{model(agent)}]</span>
              </Show>
              <Show when={agent.title}>
                <span fg={colors().muted}>: {agent.title}</span>
              </Show>
              <span fg={colors().muted}> ({elapsedTime(props.now - agent.time.created)})</span>
              <Show when={usage(agent)}>
                <span fg={colors().muted}>{usage(agent)}</span>
              </Show>
            </text>
          )}
        </For>
        <Show when={hidden() > 0}>
          <text
            fg={hovered() === "more" ? colors().text : colors().muted}
            onMouseUp={() => void openAgentList()}
            onMouseOver={() => setHovered("more")}
            onMouseOut={() => setHovered(undefined)}
          >
            +{hidden()} more
          </text>
        </Show>
      </box>
    </Show>
  );
}

function CompactionActivity(props: { readonly context: Plugin.Context; readonly messages: ToolActivityProps["messages"] }) {
  const colors = createMemo(() => palette(props.context));
  const compaction = () =>
    props.messages.findLast((message) => message.type === "compaction" && message.status === "running");

  return (
    <Show when={compaction()}>
      {(value) => (
        <text wrapMode="none">
          <span fg={colors().warning}>◐ </span>
          <span fg={colors().info}>Compacting</span>
          <span fg={colors().muted}> ({value().reason})</span>
        </text>
      )}
    </Show>
  );
}

async function openShellMenu(context: Plugin.Context, messages: ToolActivityProps["messages"], now: number) {
  const location = context.location;
  if (location) {
    await context.data.shell.sync(location);
  }

  const all = location ? context.data.shell.list(location) ?? [] : [];
  if (all.length === 0) {
    await context.ui.dialog.alert({ title: "Shells", message: "No shell commands are running." });
    return;
  }

  const selected = await context.ui.dialog.select({
    title: "Shells",
    options: all.map((shell) => ({
      title: shell.command.split("\n")[0] || shell.id,
      value: shell.id,
      description: `${shell.status} · ${elapsedTime((shell.time.completed ?? now) - shell.time.started)} · ${shell.cwd}`,
    })),
  });

  if (!selected) {
    return;
  }

  const message = messages.find((candidate) => candidate.type === "shell" && candidate.shellID === selected);
  const output = message?.type === "shell" ? message.output?.output?.trim() : undefined;
  await context.ui.dialog.alert({
    title: "Shell output",
    message: output || "No output available.",
  });
}

function ShellActivity(props: {
  readonly context: Plugin.Context;
  readonly messages: ToolActivityProps["messages"];
  readonly now: number;
}) {
  const colors = createMemo(() => palette(props.context));
  const [hovered, setHovered] = createSignal<string>();
  const shells = () => props.messages.filter(isRunningShell).slice(-2);
  return (
    <Show when={shells().length > 0}>
      <box flexDirection="column" flexShrink={1} minWidth={0}>
        <For each={shells()}>
          {(shell) => (
            <text
              flexShrink={1}
              minWidth={0}
              truncate
              wrapMode="none"
              onMouseUp={() => void openShellMenu(props.context, props.messages, props.now)}
              onMouseOver={() => setHovered(shell.id)}
              onMouseOut={() => setHovered(undefined)}
            >
              <span fg={colors().warning}>◐ </span>
              <span fg={hovered() === shell.id ? colors().text : colors().info}>Bash</span>
              <span fg={colors().muted}>: {shell.command}</span>
              <span fg={colors().muted}> ({elapsedTime(props.now - shell.time.created)})</span>
            </text>
          )}
        </For>
      </box>
    </Show>
  );
}

function CodexUsageStatus(props: { readonly context: Plugin.Context }) {
  const colors = createMemo(() => palette(props.context));
  const [usage, setUsage] = createSignal<CodexUsage>();

  onMount(() => {
    let active = true;
    let generation = 0;
    let request: AbortController | undefined;
    const refresh = async () => {
      const current = generation + 1;
      generation = current;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const timeout = setTimeout(() => controller.abort(), CODEX_USAGE_TIMEOUT_MS);

      try {
        const value = await loadCodexUsage(controller.signal);
        if (active && current === generation) {
          setUsage(value);
        }
      } catch {
        if (active && current === generation) {
          setUsage(undefined);
        }
      } finally {
        clearTimeout(timeout);
      }
    };

    void refresh();
    const interval = setInterval(() => void refresh(), CODEX_USAGE_REFRESH_MS);
    onCleanup(() => {
      active = false;
      request?.abort();
      clearInterval(interval);
    });
  });

  return (
    <Show when={usage()}>
      {(value) => (
        <text flexShrink={1} minWidth={0} truncate wrapMode="none">
          <span fg={colors().muted}>Usage </span>
          <span fg={colors().info}>{codexUsageText(value())}</span>
        </text>
      )}
    </Show>
  );
}

function Hud(props: HudProps) {
  const [now, setNow] = createSignal(Date.now());

  createEffect(() => {
    const sessionID = props.sessionID();
    if (!sessionID) {
      return;
    }

    void props.context.data.session.sync(sessionID);
    void props.context.data.session.message.sync(sessionID);
  });

  onMount(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    onCleanup(() => clearInterval(timer));
  });

  const colors = createMemo(() => palette(props.context));
  const session = () => {
    const sessionID = props.sessionID();
    if (!sessionID) {
      return undefined;
    }

    return props.context.data.session.get(sessionID);
  };

  const messages = () => {
    const current = session();
    if (!current) {
      return [];
    }

    return props.context.data.session.message.list(current.id);
  };
  const selectedModel = () => modelRef(session()?.model, messages());
  const model = () => {
    const current = session();
    return current ? modelLabel(props.context, selectedModel(), current.location) : undefined;
  };
  const project = () => projectName(props.context);
  const branch = () => {
    const location = props.context.location;
    if (!location) {
      return undefined;
    }

    return props.context.data.location.vcs.info(location)?.branch.current;
  };
  const context = createMemo(() => {
    const current = session();
    if (!current) {
      return undefined;
    }

    const models = props.context.data.location.model.list(current.location);
    if (!models) {
      return undefined;
    }

    return contextInfo({
      model: selectedModel(),
      models,
      messages: messages(),
    });
  });

  return (
    <box flexDirection="row" flexShrink={1} minWidth={0} width="100%" gap={2} justifyContent="space-between">
      <box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Show when={model() || project() || branch()}>
          <box flexDirection="row" flexShrink={1} gap={1} minWidth={0}>
            <Show when={model()}>
              {(label) => (
                <text fg={colors().info} truncate wrapMode="none">
                  [{label()}]
                </text>
              )}
            </Show>
            <Show when={model() && project()}>
              <text fg={colors().muted}>│</text>
            </Show>
            <Show when={project()}>
              {(label) => (
                <text flexShrink={1} fg={colors().warning} minWidth={0} truncate wrapMode="none">
                  {label()}
                </text>
              )}
            </Show>
            <Show when={props.options.git}>
              <GitStatus branch={branch()} context={props.context} />
            </Show>
          </box>
        </Show>
        <Show when={props.options.context && context()}>
          {(info) => {
            const segments = () => barSegments(info().percent);
            return (
              <box flexDirection="row" flexShrink={1} gap={1} minWidth={0}>
                <text fg={colors().muted}>Context</text>
                <text wrapMode="none">
                  <span fg={contextColor(props.context, info().percent)}>{segments().filled}</span>
                  <span fg={colors().muted}>{segments().empty}</span>
                </text>
                <text fg={contextColor(props.context, info().percent)}>{info().percent}%</text>
                <text fg={colors().muted}>│</text>
                <text fg={colors().muted}>
                  {formatTokens(info().used)} / {formatTokens(info().limit)}
                </text>
                <Show when={compactionWarning(info().percent)}>
                  <text fg={colors().muted}>│</text>
                  <text fg={colors().warning}>! compaction likely soon</text>
                </Show>
                <Show when={props.options.codexUsage}>
                  <text fg={colors().muted}>│</text>
                  <CodexUsageStatus context={props.context} />
                </Show>
              </box>
            );
          }}
        </Show>
        <Show when={props.options.compaction}>
          <CompactionActivity context={props.context} messages={messages()} />
        </Show>
        <Show when={props.options.tools}>
          <ToolActivity context={props.context} messages={messages()} />
          <ToolFailure context={props.context} messages={messages()} now={now()} />
        </Show>
        <Show when={props.options.shell}>
          <ShellActivity context={props.context} messages={messages()} now={now()} />
        </Show>
      </box>
      <Show when={props.options.agents && props.sessionID()}>
        {(id) => <AgentActivity context={props.context} now={now()} sessionID={id()} />}
      </Show>
    </box>
  );
}

function toolColor(context: Plugin.Context, status: "completed" | "error" | "running") {
  if (status === "completed") return context.theme.text.feedback.success.base;
  if (status === "error") return context.theme.text.feedback.error.base;
  return context.theme.text.feedback.warning.base;
}

function toolMark(status: "completed" | "error" | "running"): string {
  if (status === "completed") return "✓";
  if (status === "error") return "!";
  return "◐";
}

function isRunningShell(message: SessionMessage): message is ShellMessage {
  return message.type === "shell" && message.status === "running";
}

function vcsInput(context: Plugin.Context): { readonly location: { readonly directory: string } } | undefined {
  const location = context.location;
  if (!location) {
    return undefined;
  }

  return { location: { directory: location.directory } };
}

export default Plugin.define({
  id: "opencode-hud",
  setup(context) {
    const options = hudOptions(context.options);
    return context.ui.slot({
      replace: "prompt.footer",
      render: (input) => <Hud context={context} options={options} sessionID={() => input.sessionID} />,
    });
  },
});
