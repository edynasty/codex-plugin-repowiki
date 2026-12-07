import {
  execFile,
  spawn,
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
  type SpawnOptionsWithoutStdio,
} from "node:child_process";

export interface ExecCommandOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeout?: number;
  maxBuffer?: number;
}

export interface ExecCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function execCommand(
  command: string,
  args: string[] = [],
  options: ExecCommandOptions = {},
): Promise<ExecCommandResult> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeout,
        maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error) {
          const err = error as NodeJS.ErrnoException & {
            stdout?: string;
            stderr?: string;
          };
          err.stdout = typeof stdout === "string" ? stdout : String(stdout ?? "");
          err.stderr = typeof stderr === "string" ? stderr : String(stderr ?? "");
          reject(err);
          return;
        }
        resolve({
          stdout: typeof stdout === "string" ? stdout : String(stdout ?? ""),
          stderr: typeof stderr === "string" ? stderr : String(stderr ?? ""),
          exitCode: 0,
        });
      },
    );
  });
}

export function spawnProcess(
  command: string,
  args: string[] = [],
  options: SpawnOptionsWithoutStdio & { stdio?: "pipe" } = {},
): ChildProcessWithoutNullStreams {
  return spawn(command, args, {
    ...options,
    stdio: "pipe",
    windowsHide: true,
  });
}

export async function terminateProcess(
  child: ChildProcess | null | undefined,
  graceMs = 3_000,
): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };

    child.once("exit", finish);
    child.once("close", finish);

    try {
      child.kill("SIGTERM");
    } catch {
      finish();
      return;
    }

    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore already-exited
        }
      }
      setTimeout(finish, 150);
    }, graceMs);
    timer.unref?.();
  });
}
