// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';

const SHELLS = ['bash', 'zsh', 'fish', 'powershell'] as const;

export default defineCommand({
  path: ['completion'],
  summary: 'Print a shell completion script',
  description: 'Completes commands, flags and flag values, node types, diagnostic codes, doc slugs and flow files, asking `initfinity complete` each time (no network). Install with, for example, `initfinity completion zsh > ~/.zfunc/_initfinity`.',
  examples: [{ cmd: 'initfinity completion bash', why: 'Print the bash script' }],
  input: z.object({ shell: z.enum(SHELLS).meta({ positional: true, description: SHELLS.join(', ') }) }),
  output: z.object({ shell: z.enum(SHELLS), script: z.string() }),
  errors: ['USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: (input, ctx) => {
    let script: string;
    switch (input.shell) {
      case 'bash':
        script = `_initfinity() {
  local cur="\${COMP_WORDS[COMP_CWORD]}" out files=0
  out=$("\${COMP_WORDS[0]}" complete --text -- "\${COMP_WORDS[@]:1:COMP_CWORD}" 2>/dev/null) || return
  COMPREPLY=()
  while IFS= read -r line; do
    if [ "$line" = ":files" ]; then files=1; elif [ -n "$line" ]; then COMPREPLY+=("$line"); fi
  done <<< "$out"
  if [ "$files" = 1 ] && [ "\${#COMPREPLY[@]}" -eq 0 ]; then COMPREPLY=( $(compgen -f -- "$cur") ); fi
}
complete -o filenames -F _initfinity initfinity infy
`;
        break;
      case 'zsh':
        script = `#compdef initfinity infy
_initfinity() {
  local -a out
  out=("\${(@f)$("$words[1]" complete --text -- "\${(@)words[2,CURRENT]}" 2>/dev/null)}")
  if [[ "$out[-1]" == ":files" ]]; then
    out=("\${(@)out[1,-2]}")
    (( \${#out} )) && compadd -- "\${out[@]}"
    (( \${#out} )) || _files
  else
    out=("\${(@)out:#}")
    (( \${#out} )) && compadd -- "\${out[@]}"
  fi
}
_initfinity "$@"
`;
        break;
      case 'fish':
        script = `function __initfinity_complete
  set -l words (commandline -opc)[2..] (commandline -ct)
  for line in ($argv[1] complete --text -- $words 2>/dev/null)
    test "$line" != ":files"; and echo $line
  end
end
complete -c initfinity -f -a '(__initfinity_complete initfinity)'
complete -c infy -f -a '(__initfinity_complete infy)'
`;
        break;
      default:
        script = `Register-ArgumentCompleter -Native -CommandName initfinity, infy -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $words = @($commandAst.CommandElements | Select-Object -Skip 1 | ForEach-Object { $_.ToString() })
  if ($wordToComplete -eq '') { $words += '' }
  & $commandAst.CommandElements[0].ToString() complete --text -- @words 2>$null | Where-Object { $_ -and $_ -ne ':files' } |
    ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
}
`;
    }
    return { shell: input.shell, script };
  },
  render: (d) => d.script.replace(/\n$/, ''),
});
