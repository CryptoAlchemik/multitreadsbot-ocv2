import { quoteShellArg } from "../shell.js";
import type { CommandExecutor } from "./executor.js";

const DEFAULT_KIT_DIR = "/var/opt/opencode-stack-backup";

export interface WizardEvent {
  readonly ts: string;
  readonly status: "ok" | "skipped" | "failed";
  readonly action: string;
  readonly detail?: string;
  readonly component?: string;
}

export interface RunWizardOptions {
  readonly sshAlias: string;
  readonly selectionPath: string;
  readonly credentialsPath: string;
  readonly identityPath?: string;
  readonly dryRun: boolean;
  readonly serverAlias?: string;
  readonly useGit?: boolean;
}

export interface WizardResult {
  readonly ok: boolean;
  readonly events: readonly WizardEvent[];
  readonly error?: string;
}

export interface OnboardingKitProvider {
  runWizard(
    executor: CommandExecutor,
    options: RunWizardOptions,
    onEvent: (event: WizardEvent) => void | Promise<void>,
  ): Promise<WizardResult>;
}

export interface DefaultOnboardingKitProviderOptions {
  readonly kitDir?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseWizardEvent(line: string): WizardEvent | null {
  try {
    const parsed = JSON.parse(line) as unknown;
    if (!isRecord(parsed)) {
      return null;
    }

    const ts = parsed.ts;
    const status = parsed.status;
    const action = parsed.action;
    const detail = parsed.detail;
    const component = parsed.component;

    if (typeof ts !== "string" || typeof action !== "string") {
      return null;
    }

    if (status !== "ok" && status !== "skipped" && status !== "failed") {
      return null;
    }

    return {
      ts,
      status,
      action,
      ...(typeof detail === "string" ? { detail } : {}),
      ...(typeof component === "string" ? { component } : {}),
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

function buildWizardCommand(kitDir: string, options: RunWizardOptions): string {
  const args = [
    "node",
    "scripts/server-restore-wizard.mjs",
    "--jsonl-stdout",
    "--yes",
    "--selection",
    options.selectionPath,
    "--credentials",
    options.credentialsPath,
  ];

  if (options.serverAlias) {
    args.push("--alias", options.serverAlias);
  }

  if (options.identityPath) {
    args.push("--identity", options.identityPath);
  }

  if (options.useGit) {
    args.push("--git");
  }

  if (options.dryRun) {
    args.push("--dry-run");
  }

  return `cd ${quoteShellArg(kitDir)} && ${args.map(quoteShellArg).join(" ")}`;
}

export function formatWizardEvent(event: WizardEvent): string {
  if (event.action === "bootstrap-output") {
    return event.detail ?? "";
  }

  if (event.action === "remove-dry-run") {
    return `[would remove] ${event.component ?? event.detail ?? "none"}`;
  }

  if (event.component) {
    return `[${event.action}] ${event.component}: ${event.detail ?? event.status}`;
  }

  return `[${event.action}] ${event.detail ?? event.status}`;
}

export class DefaultOnboardingKitProvider implements OnboardingKitProvider {
  private readonly kitDir: string;

  constructor(options: DefaultOnboardingKitProviderOptions = {}) {
    this.kitDir = options.kitDir ?? process.env.SERVER_ONBOARDING_RESTORE_DIR ?? DEFAULT_KIT_DIR;
  }

  async runWizard(
    executor: CommandExecutor,
    options: RunWizardOptions,
    onEvent: (event: WizardEvent) => void | Promise<void>,
  ): Promise<WizardResult> {
    const events: WizardEvent[] = [];

    try {
      await executor.execFile("ssh", [options.sshAlias, buildWizardCommand(this.kitDir, options)], {
        onOutput: (output) => {
          for (const line of output.text.split(/\r?\n/).filter(Boolean)) {
            const event = parseWizardEvent(line);
            if (!event) {
              continue;
            }
            events.push(event);
            void onEvent(event);
          }
        },
      });

      return { ok: true, events };
    } catch (error) {
      return {
        ok: false,
        events,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
