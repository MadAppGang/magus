export function repairCommand(message: string): string {
  // Each operand joins single-quoted parts and escaped apostrophes without spaces between them.
  const command = message.match(/\bmv[ \t]+-n[ \t]+(?:'[^'\r\n]*'|\\')+[ \t]+(?:'[^'\r\n]*'|\\')+/)?.[0];
  if (!command) throw new Error("No shell repair in: " + message);
  return command;
}
