import { blocksShellCss, type Theme } from '@commerce/core'

type BlocksShellStyleProps = { theme: Theme }

/**
 * The Blocks tokens inside an imported theme's page, for a theme converted to Blocks sections one
 * at a time (`blocksShellCss`); nothing for every other imported theme.
 */
export default function BlocksShellStyle({ theme }: BlocksShellStyleProps) {
  // Early returns
  const css = blocksShellCss(theme)
  if (!css) return null

  // Render logic
  // biome-ignore lint/security/noDangerouslySetInnerHtml: CSS built only from ThemeSchema-validated numbers and scheme ids.
  return <style dangerouslySetInnerHTML={{ __html: css }} />
}
