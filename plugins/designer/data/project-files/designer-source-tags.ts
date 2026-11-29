/**
 * Storybook-only Vite transform: tags every JSX element written in a project file with
 * `data-dsrc="<project-relative file>:<line>"`, the file and line its JSX is written on.
 *
 * Tagged: intrinsic elements (`<div>`, `<a>`, `<my-element>`), member-expression tags
 * (`<Slot.Root>`, `<SelectPrimitive.Trigger>`) and dynamic tags, i.e. a capitalised local
 * binding that holds a tag rather than a component definition
 * (`const Comp = asChild ? Slot.Root : "button"`, or a destructured `as: Comp = "div"`).
 * Components referenced by an imported or declared name (`<Button>`) are not tagged: their
 * own root carries the tag of the file that defines it.
 *
 * The attribute is placed after every other attribute, spreads included, so a component's
 * own tag wins over a `data-dsrc` that arrives through `{...props}`.
 *
 * Fragments are never tagged (React rejects unknown props on them). An element that
 * already carries `data-dsrc` is left alone.
 *
 * The dev server also answers `/__designer/project.json` with the project's identity (a hash
 * of its real path, never the path), so designer can tell this project's Storybook from a
 * sibling checkout's serving the same story paths on the same port.
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";
import MagicString from "magic-string";
import ts from "typescript";
import type { Plugin } from "vite";

export type DesignerSourceTagsOptions = {
	/** Project root that tags are relative to. */
	root: string;
};

const JSX_FILE = /\.[jt]sx$/;

/** Where the dev server answers which project it serves; designer reuses a server only on a match. */
export const PROJECT_MARKER_PATH = "/__designer/project.json";

/** The 16-hex identity of a project directory: the first 16 hex of sha256 over its real path. */
function projectIdentity(root: string): string {
	let real = root;
	try {
		real = realpathSync(root);
	} catch {
		// An unresolvable root keeps its resolved form.
	}
	return createHash("sha256").update(real).digest("hex").slice(0, 16);
}

export function designerSourceTags(options: DesignerSourceTagsOptions): Plugin {
	const root = path.resolve(options.root);
	const marker = JSON.stringify({ project: projectIdentity(root) });
	return {
		name: "designer-source-tags",
		enforce: "pre",
		configureServer(server) {
			server.middlewares.use(PROJECT_MARKER_PATH, (_req, res) => {
				res.setHeader("Content-Type", "application/json");
				res.setHeader("Cache-Control", "no-store");
				res.end(marker);
			});
		},
		transform(code, id) {
			const file = id.split("?")[0] ?? id;
			if (!JSX_FILE.test(file) || file.includes(`${path.sep}node_modules${path.sep}`)) {
				return null;
			}
			const relative = path.relative(root, file);
			if (relative.startsWith("..") || path.isAbsolute(relative)) {
				return null;
			}
			const projectFile = relative.split(path.sep).join("/");
			return tagSource(code, file, projectFile);
		},
	};
}

export function tagSource(
	code: string,
	fileName: string,
	projectFile: string,
): { code: string; map: ReturnType<MagicString["generateMap"]> } | null {
	const kind = fileName.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX;
	const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, kind);
	const dynamicTags = collectDynamicTags(source);
	const output = new MagicString(code);
	let changed = false;

	const visit = (node: ts.Node): void => {
		if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
			if (shouldTag(node.tagName, dynamicTags) && !hasSourceTag(node.attributes)) {
				const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
				output.appendLeft(node.attributes.end, ` data-dsrc="${projectFile}:${line + 1}"`);
				changed = true;
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(source);

	if (!changed) {
		return null;
	}
	return {
		code: output.toString(),
		map: output.generateMap({ source: fileName, includeContent: true, hires: true }),
	};
}

function shouldTag(tagName: ts.JsxTagNameExpression, dynamicTags: ReadonlySet<string>): boolean {
	if (ts.isIdentifier(tagName)) {
		const name = tagName.text;
		if (name === "Fragment") {
			return false;
		}
		const first = name.charAt(0);
		const intrinsic = first === first.toLowerCase() && first !== first.toUpperCase();
		return intrinsic || name.includes("-") || dynamicTags.has(name);
	}
	if (ts.isPropertyAccessExpression(tagName)) {
		return tagName.name.text !== "Fragment";
	}
	if (ts.isJsxNamespacedName(tagName)) {
		return true;
	}
	return false;
}

function hasSourceTag(attributes: ts.JsxAttributes): boolean {
	return attributes.properties.some(
		(property) => ts.isJsxAttribute(property) && property.name.getText() === "data-dsrc",
	);
}

/**
 * Capitalised local bindings that hold a tag: a variable initialised with a string, a
 * member expression, another identifier, or a conditional or logical expression over
 * those; or a destructured binding whose default value is a string.
 */
function collectDynamicTags(source: ts.SourceFile): Set<string> {
	const names = new Set<string>();
	const visit = (node: ts.Node): void => {
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
			if (isCapitalised(node.name.text) && holdsTag(node.initializer)) {
				names.add(node.name.text);
			}
		}
		if (ts.isBindingElement(node) && ts.isIdentifier(node.name) && node.initializer) {
			if (isCapitalised(node.name.text) && ts.isStringLiteralLike(node.initializer)) {
				names.add(node.name.text);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return names;
}

function holdsTag(expression: ts.Expression): boolean {
	const inner = unwrap(expression);
	if (ts.isStringLiteralLike(inner) || ts.isPropertyAccessExpression(inner) || ts.isIdentifier(inner)) {
		return true;
	}
	if (ts.isConditionalExpression(inner)) {
		return holdsTag(inner.whenTrue) && holdsTag(inner.whenFalse);
	}
	if (ts.isBinaryExpression(inner)) {
		const operator = inner.operatorToken.kind;
		const logical =
			operator === ts.SyntaxKind.BarBarToken ||
			operator === ts.SyntaxKind.QuestionQuestionToken ||
			operator === ts.SyntaxKind.AmpersandAmpersandToken;
		return logical && holdsTag(inner.right);
	}
	return false;
}

function unwrap(expression: ts.Expression): ts.Expression {
	let current = expression;
	while (
		ts.isParenthesizedExpression(current) ||
		ts.isAsExpression(current) ||
		ts.isSatisfiesExpression(current) ||
		ts.isNonNullExpression(current)
	) {
		current = current.expression;
	}
	return current;
}

function isCapitalised(name: string): boolean {
	const first = name.charAt(0);
	return first !== first.toLowerCase() && first === first.toUpperCase();
}
