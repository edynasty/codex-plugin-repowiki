import { ZodError } from "zod";
import type { createHandlers } from "../core/handlers";
import type { RpcDefinition } from "../shared/protocol";
import {
  wikiCancelJobRpc,
  wikiChatProposalActionRpc,
  wikiChatResetRpc,
  wikiChatSendRpc,
  wikiCodexProvidersRpc,
  wikiConfigInspectRpc,
  wikiConfigSyncRpc,
  wikiCustomProjectsRemoveRpc,
  wikiCustomProjectsUpsertRpc,
  wikiExportConfigGetRpc,
  wikiExportConfigSaveRpc,
  wikiExportRpc,
  wikiGithubPagesAutoPublishRpc,
  wikiGithubPagesInstallWorkflowRpc,
  wikiGithubPagesPublishRpc,
  wikiGithubPagesStatusRpc,
  wikiGithubSyncAutoPushRpc,
  wikiGithubSyncInstallRpc,
  wikiGithubSyncPushRpc,
  wikiGithubSyncStatusRpc,
  wikiGitMergeResolveRpc,
  wikiGitMergeSetupRpc,
  wikiGitMergeStatusRpc,
  wikiGitSyncConfigGetRpc,
  wikiGitSyncConfigSaveRpc,
  wikiGitSyncHistoryRpc,
  wikiGitSyncMigrateCheckRpc,
  wikiGitSyncPreviewRpc,
  wikiGitSyncPullRpc,
  wikiGitSyncPushRpc,
  wikiGitSyncRunRpc,
  wikiGitSyncStatusRpc,
  wikiGitSyncTestRpc,
  wikiHooksToggleRpc,
  wikiIgnoredWorkspacesSetRpc,
  wikiInstallRwikiRpc,
  wikiJobStatusRpc,
  wikiOverviewRpc,
  wikiProjectSpacesRemoveCompositeRpc,
  wikiProjectSpacesRemoveFolderRpc,
  wikiProjectSpacesSetActiveRpc,
  wikiProjectSpacesUpsertCompositeRpc,
  wikiProjectSpacesUpsertFoldersRpc,
  wikiProjectsSummaryRpc,
  wikiReadRpc,
  wikiRegistryGetRpc,
  wikiRunActionRpc,
  wikiRwikiStatusRpc,
  wikiScanDirectoriesRpc,
  wikiSearchRpc,
  wikiStatsRpc,
  wikiTriggerAutoUpdateRpc,
  wikiTriggerHistoryRpc,
  wikiVerifyRpc,
} from "../shared/rpc";

export class RpcNotFoundError extends Error {
  readonly code = "RPC_NOT_FOUND";
  constructor(name: string) {
    super(`Unknown RPC: ${name}`);
    this.name = "RpcNotFoundError";
  }
}

export class RpcValidationError extends Error {
  readonly code = "RPC_VALIDATION_ERROR";
  constructor(name: string, detail: string) {
    super(`Invalid input for RPC "${name}": ${detail}`);
    this.name = "RpcValidationError";
  }
}

export interface RpcDispatcher {
  dispatch(name: string, rawInput: unknown): Promise<unknown>;
  names(): string[];
}

type Handlers = ReturnType<typeof createHandlers>;

interface RegisteredRpc {
  def: RpcDefinition;
  handler: (input: never) => Promise<unknown>;
}

export function createRpcDispatcher(handlers: Handlers): RpcDispatcher {
  const entries: RegisteredRpc[] = [
    { def: wikiProjectsSummaryRpc, handler: handlers.projectsSummary },
    { def: wikiOverviewRpc, handler: handlers.overview },
    { def: wikiReadRpc, handler: handlers.read },
    { def: wikiSearchRpc, handler: handlers.search },
    { def: wikiVerifyRpc, handler: handlers.verify },
    { def: wikiRunActionRpc, handler: handlers.runAction },
    { def: wikiJobStatusRpc, handler: handlers.jobStatus },
    { def: wikiCancelJobRpc, handler: handlers.cancelJob },
    { def: wikiConfigInspectRpc, handler: handlers.configInspect },
    { def: wikiRwikiStatusRpc, handler: handlers.rwikiStatus },
    { def: wikiConfigSyncRpc, handler: handlers.configSync },
    { def: wikiExportRpc, handler: handlers.exportWiki },
    { def: wikiHooksToggleRpc, handler: handlers.hooksToggle },
    { def: wikiInstallRwikiRpc, handler: handlers.installRwiki },
    { def: wikiCodexProvidersRpc, handler: handlers.codexProviders },
    { def: wikiRegistryGetRpc, handler: handlers.registryGet },
    { def: wikiCustomProjectsUpsertRpc, handler: handlers.customProjectsUpsert },
    { def: wikiCustomProjectsRemoveRpc, handler: handlers.customProjectsRemove },
    { def: wikiScanDirectoriesRpc, handler: handlers.scanDirectories },
    { def: wikiProjectSpacesUpsertFoldersRpc, handler: handlers.projectSpacesUpsertFolders },
    { def: wikiProjectSpacesRemoveFolderRpc, handler: handlers.projectSpacesRemoveFolder },
    { def: wikiProjectSpacesUpsertCompositeRpc, handler: handlers.projectSpacesUpsertComposite },
    { def: wikiProjectSpacesRemoveCompositeRpc, handler: handlers.projectSpacesRemoveComposite },
    { def: wikiProjectSpacesSetActiveRpc, handler: handlers.projectSpacesSetActive },
    { def: wikiExportConfigGetRpc, handler: handlers.exportConfigGet },
    { def: wikiExportConfigSaveRpc, handler: handlers.exportConfigSave },
    { def: wikiIgnoredWorkspacesSetRpc, handler: handlers.ignoredWorkspacesSet },
    { def: wikiTriggerHistoryRpc, handler: handlers.triggerHistory },
    { def: wikiTriggerAutoUpdateRpc, handler: handlers.triggerAutoUpdate },
    { def: wikiChatSendRpc, handler: handlers.chatSend },
    { def: wikiChatProposalActionRpc, handler: handlers.chatProposalAction },
    { def: wikiChatResetRpc, handler: handlers.chatReset },
    { def: wikiGithubSyncStatusRpc, handler: handlers.githubSyncStatus },
    { def: wikiGithubSyncInstallRpc, handler: handlers.githubSyncInstall },
    { def: wikiGithubSyncPushRpc, handler: handlers.githubSyncPush },
    { def: wikiGithubSyncAutoPushRpc, handler: handlers.githubSyncAutoPush },
    { def: wikiGithubPagesStatusRpc, handler: handlers.githubPagesStatus },
    { def: wikiGithubPagesPublishRpc, handler: handlers.githubPagesPublish },
    { def: wikiGithubPagesAutoPublishRpc, handler: handlers.githubPagesAutoPublish },
    { def: wikiGithubPagesInstallWorkflowRpc, handler: handlers.githubPagesInstallWorkflow },
    { def: wikiStatsRpc, handler: handlers.stats },
    { def: wikiGitSyncStatusRpc, handler: handlers.gitSyncStatus },
    { def: wikiGitSyncConfigGetRpc, handler: handlers.gitSyncConfigGet },
    { def: wikiGitSyncConfigSaveRpc, handler: handlers.gitSyncConfigSave },
    { def: wikiGitSyncTestRpc, handler: handlers.gitSyncTest },
    { def: wikiGitSyncPullRpc, handler: handlers.gitSyncPull },
    { def: wikiGitSyncPushRpc, handler: handlers.gitSyncPush },
    { def: wikiGitSyncRunRpc, handler: handlers.gitSyncRun },
    { def: wikiGitSyncHistoryRpc, handler: handlers.gitSyncHistory },
    { def: wikiGitSyncMigrateCheckRpc, handler: handlers.gitSyncMigrateCheck },
    { def: wikiGitSyncPreviewRpc, handler: handlers.gitSyncPreview },
    { def: wikiGitMergeStatusRpc, handler: handlers.gitMergeStatus },
    { def: wikiGitMergeSetupRpc, handler: handlers.gitMergeSetup },
    { def: wikiGitMergeResolveRpc, handler: handlers.gitMergeResolve },
  ];

  const byName = new Map<string, RegisteredRpc>(
    entries.map((entry) => [entry.def.name, entry]),
  );

  return {
    names(): string[] {
      return Array.from(byName.keys());
    },

    async dispatch(name: string, rawInput: unknown): Promise<unknown> {
      const entry = byName.get(name);
      if (!entry) {
        throw new RpcNotFoundError(name);
      }

      let parsedInput: unknown;
      try {
        parsedInput = entry.def.input.parse(rawInput ?? {});
      } catch (err) {
        const detail =
          err instanceof ZodError
            ? err.issues.map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`).join("; ")
            : err instanceof Error
              ? err.message
              : String(err);
        throw new RpcValidationError(name, detail);
      }

      const output = await entry.handler(parsedInput as never);
      return entry.def.output.parse(output);
    },
  };
}
