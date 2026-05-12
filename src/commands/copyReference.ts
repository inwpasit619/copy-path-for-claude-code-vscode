import * as vscode from 'vscode';
import { build, joinReferences, formatOutput } from '../builders/referenceBuilder';
import { getSettings } from '../config/settings';
import { showCopyNotification } from '../notifications/notifier';

/**
 * Builds reference strings from editor selections.
 * - Single cursor (no selection) → file path only
 * - Multi-cursor or text selection → includes line numbers
 */
function buildEditorRefs(editor: vscode.TextEditor, relativePath: string, refs: string[]): void {
  if (editor.selections.length === 1 && editor.selections[0].isEmpty) {
    refs.push(build(relativePath));
    return;
  }

  for (const selection of editor.selections) {
    if (selection.isEmpty) {
      const line = selection.active.line + 1;
      refs.push(build(relativePath, line));
    } else {
      const startLine = selection.start.line + 1;
      let endLine = selection.end.line + 1;

      if (selection.end.character === 0 && endLine > startLine) {
        endLine--;
      }

      refs.push(build(relativePath, startLine, endLine));
    }
  }
}

/**
 * Writes references to clipboard and shows notification.
 */
async function writeAndNotify(refs: string[]): Promise<void> {
  if (refs.length === 0) {
    return;
  }

  const settings = getSettings();
  const joined = joinReferences(refs, settings.multipleReferencesSeparator);
  const finalText = formatOutput(joined, settings.appendTrailingSpace);

  await vscode.env.clipboard.writeText(finalText);

  if (settings.showNotification) {
    const message = refs.length === 1
      ? `Copied: ${refs[0]}`
      : `Copied ${refs.length} references`;
    showCopyNotification(message);
  }
}

/**
 * Main copy command — handles editor context menu, explorer context menu, and keyboard shortcut.
 */
export async function copyReference(clickedUri?: vscode.Uri, selectedUris?: vscode.Uri[]): Promise<void> {
  const refs: string[] = [];

  if (selectedUris && selectedUris.length > 0) {
    for (const uri of selectedUris) {
      const relativePath = vscode.workspace.asRelativePath(uri, false);
      const stat = await vscode.workspace.fs.stat(uri);
      const resolvedPath = (stat.type & vscode.FileType.Directory) ? `${relativePath}/` : relativePath;
      refs.push(build(resolvedPath));
    }

  } else if (clickedUri) {
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document.uri.toString() === clickedUri.toString()) {
      buildEditorRefs(editor, vscode.workspace.asRelativePath(editor.document.uri, false), refs);
    } else {
      const relativePath = vscode.workspace.asRelativePath(clickedUri, false);
      const stat = await vscode.workspace.fs.stat(clickedUri);
      const resolvedPath = (stat.type & vscode.FileType.Directory) ? `${relativePath}/` : relativePath;
      refs.push(build(resolvedPath));
    }

  } else {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showWarningMessage('Copy Path for Claude Code: No active editor');
      return;
    }
    buildEditorRefs(editor, vscode.workspace.asRelativePath(editor.document.uri, false), refs);
  }

  await writeAndNotify(refs);
}

/**
 * Explorer keyboard shortcut command — uses built-in copyRelativeFilePath to get selected paths.
 */
export async function copyFromExplorer(): Promise<void> {
  const savedClipboard = await vscode.env.clipboard.readText();

  await vscode.commands.executeCommand('copyRelativeFilePath');

  const copiedPaths = await vscode.env.clipboard.readText();
  if (copiedPaths === savedClipboard || !copiedPaths.trim()) {
    return;
  }

  const workspaceFolders = vscode.workspace.workspaceFolders ?? [];

  const refs = await Promise.all(
    copiedPaths
      .split('\n')
      .filter((p: string) => p.trim())
      .map(async (p: string) => {
        const trimmed = p.trim();
        for (const folder of workspaceFolders) {
          try {
            const uri = vscode.Uri.joinPath(folder.uri, trimmed);
            const stat = await vscode.workspace.fs.stat(uri);
            if (stat.type & vscode.FileType.Directory) {
              return build(`${trimmed}/`);
            }
            break;
          } catch { /* try next workspace folder */ }
        }
        return build(trimmed);
      })
  );

  await writeAndNotify(refs);
}
