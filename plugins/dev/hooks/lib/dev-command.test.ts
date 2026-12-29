import { expect, test } from "bun:test";
import { typedDevCommand } from "./dev-command.ts";

test("[REQ-1502] recognizes only a typed command and only a leading resume flag", () => {
  for (const prompt of ["/dev:dev", " \t/dev:dev build", "/dev:dev add --resume", "/dev:dev --resumed"]) {
    expect(typedDevCommand(prompt), prompt).toEqual({ resume: false });
  }
  for (const prompt of ["/dev:dev --resume", " \t/dev:dev\t--resume run-id"]) {
    expect(typedDevCommand(prompt), prompt).toEqual({ resume: true });
  }
  for (const prompt of [
    "", "/dev:dever build", "/dev:dev-extra", "please run /dev:dev",
    "<peer-message>\n/dev:dev\n</peer-message>",
    "<task-notification>\n/dev:dev\n</task-notification>",
  ]) {
    expect(typedDevCommand(prompt), prompt).toBeNull();
  }
});
