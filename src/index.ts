import type { AutocompleteItem } from '@earendil-works/pi-tui'
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'

import { loadPlanBadge, loadPlanShortcut } from './shortcut'

/**
 * pi-plan — Plan 模式扩展：只读规划，禁止 edit/write 落地。
 *
 * - 进入/退出：/plan（进入）、/plan exit（退出）、/plan status（状态），或快捷键切换（默认 Tab）
 * - 快捷键在加载期解析：环境变量 PI_PLAN_SHORTCUT 优先，其次 <agent-dir>/pi-plan.json 的 shortcut 字段；改后需 /reload
 * - 标记显隐在加载期解析同一配置文件的 badge 字段（缺省显示），改后需 /reload
 * - 状态只由本扩展在当前运行时管理，不写入会话记录；reload/新会话后从关闭状态开始
 * - active tools 列表保持不变，避免重建 system prompt，保持工具描述与缓存前缀稳定
 * - context 在每次 LLM 调用前临时注入当前模式提醒（provider 无关，追加到消息末尾），不写会话记录、不改 system prompt
 * - 只写一处 UI：激活时在编辑器上方放一行标记，退出或配置关闭时清除；footer 状态由订阅方自行设置
 * - bash 未限制（用户确认，靠提示自律）
 * - 已知 tradeoff：全局 Tab 会吞编辑器 Tab 补全
 */

/**
 * Plan 运行时状态事件通道。独立包自带常量，不依赖任何宿主包的内部模块；
 * 订阅方（如 pi-kit 的 editor-bg）按同一字符串订阅即可同步显示。
 */
export const PLAN_MODE_EVENT = 'pi-plan:mode'

/** 事件负载：只描述 Plan 是否激活，真实状态由本扩展持有。 */
export type PlanModeEvent = { enabled: boolean }

/** 标记 widget 的 key：状态切换时用它覆盖或清除，保证宿主上只有一行标记。 */
const PLAN_BADGE_KEY = 'plan-mode'

export default function (pi: ExtensionAPI) {
  /** 当前运行时 Plan 状态；对外只通过事件暴露给订阅方作为显示镜像。 */
  let planActive = false

  // 标记显隐是加载期配置：写错的配置在加载时直接报错，不被静默当成默认值。
  const showPlanBadge = loadPlanBadge()

  /** 生成标记内容：未激活或配置隐藏时返回 undefined，由宿主清掉已有标记。 */
  function planBadgeLines(ctx: ExtensionContext): string[] | undefined {
    if (!showPlanBadge || !planActive) return undefined
    const { theme } = ctx.ui
    // 颜色与加粗只编码「当前处于拦截状态」，正文弱化，标记本身不承担其他信息。
    const label = theme.style('▌ plan', { fg: 'warning', bold: true })
    return [`${label} ${theme.fg('dim', '只读规划，edit/write 已拦截')}`]
  }

  /** 把当前状态同步到编辑器上方的标记；隐藏时传 undefined 清除，避免残留。 */
  function syncPlanBadge(ctx: ExtensionContext): void {
    ctx.ui.setWidget(PLAN_BADGE_KEY, planBadgeLines(ctx), { placement: 'aboveEditor' })
  }

  /** 设置 Plan 状态；不写 session entry，只发布事件并同步标记。 */
  function setPlanMode(enabled: boolean, ctx: ExtensionContext): boolean {
    if (planActive === enabled) return false
    planActive = enabled
    pi.events.emit(PLAN_MODE_EVENT, { enabled: planActive } satisfies PlanModeEvent)
    syncPlanBadge(ctx)
    return true
  }

  // 命令在 agent 运行中也会立即执行，此时发消息必须指明排队位置，否则 Pi 直接拒绝；
  // 该参数仅在运行中被读取，空闲时忽略，因此平时行为不变。
  const DELIVER_AS_STEER = { deliverAs: 'steer' } as const

  // 键位只能在工厂期注册，配置改动需 /reload 生效。
  pi.registerShortcut(loadPlanShortcut(), {
    description: '切换 Plan 模式（进入时拦截 edit/write）',
    handler: async (ctx) => {
      const changed = setPlanMode(!planActive, ctx)
      if (changed) {
        ctx.ui.notify(planActive ? 'Plan 模式已进入' : 'Plan 模式已退出', 'info')
      }
    }
  })

  pi.registerCommand('plan', {
    description: '进入、退出或查看 Plan 模式状态（/plan 与 /plan exit 后可跟提示词直接发送）',
    // 仅为已支持的子命令提供补全，避免把未知参数当成状态切换。
    getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
      const items: AutocompleteItem[] = [
        { value: 'enter', label: 'enter' },
        { value: 'exit', label: 'exit' },
        { value: 'status', label: 'status' }
      ]
      const matches = items.filter((item) => item.value.startsWith(prefix))
      return matches.length > 0 ? matches : null
    },
    handler: async (args, ctx) => {
      const trimmed = args.trim()
      // 只按首个空白切分子命令，剩余部分原样保留（含换行的多行提示词不被压平）。
      const splitAt = trimmed.search(/\s/)
      const command = splitAt === -1 ? trimmed : trimmed.slice(0, splitAt)
      const remainder = splitAt === -1 ? '' : trimmed.slice(splitAt).trim()
      if (command === 'status') {
        ctx.ui.notify(planActive ? 'Plan 模式：已激活' : 'Plan 模式：未激活', 'info')
        return
      }
      if (command === 'exit') {
        const changed = setPlanMode(false, ctx)
        ctx.ui.notify(changed ? 'Plan 模式已退出' : 'Plan 模式本来就是关闭的', 'info')
        // 退出后紧跟的文字作为用户消息发送：先退出再发，本轮请求即为可执行状态。
        if (remainder) pi.sendUserMessage(remainder, DELIVER_AS_STEER)
        return
      }
      // enter 与空参数等价；带参数时先进入 Plan，再把参数作为提示词发送。
      if (command === '' || command === 'enter') {
        const changed = setPlanMode(true, ctx)
        ctx.ui.notify(changed ? 'Plan 模式已进入' : 'Plan 模式已经开启', 'info')
        if (remainder) pi.sendUserMessage(remainder, DELIVER_AS_STEER)
        return
      }
      // 其余参数不是子命令，整体作为提示词：先进入 Plan，再作为用户消息发送。
      const entered = setPlanMode(true, ctx)
      ctx.ui.notify(entered ? 'Plan 模式已进入' : 'Plan 模式已经开启', 'info')
      pi.sendUserMessage(trimmed, DELIVER_AS_STEER)
    }
  })

  // 每次 LLM 调用前按当前状态追加一条临时提醒：context 与 provider 协议无关，
  // Pi 在请求结束后恢复原 transcript，因此不写会话、不碰 system prompt（缓存前缀不变），
  // 请求进行中切换状态对下一条请求即刻生效。
  pi.on('context', (event) => ({
    messages: [
      ...event.messages,
      {
        role: 'user',
        content: planActive ? PLAN_REMINDER : NORMAL_MODE_REMINDER,
        timestamp: Date.now()
      }
    ]
  }))

  // 工具描述保留在上下文中，仅在执行层硬拦截，覆盖请求进行中发生的状态切换。
  pi.on('tool_call', (event) => {
    if (!planActive) return
    if (event.toolName !== 'edit' && event.toolName !== 'write') return
    return {
      block: true,
      reason: 'Plan 模式：请勿调用 edit/write，仅输出计划。'
    }
  })

  // 新运行时不从会话恢复 Plan；直接置为关闭并广播给订阅方 UI。
  pi.on('session_start', (_event, ctx) => {
    planActive = false
    pi.events.emit(PLAN_MODE_EVENT, { enabled: false } satisfies PlanModeEvent)
    // 显式清除标记：交互模式会重置扩展 UI，但 RPC 等宿主不会自动清掉已有 widget。
    ctx.ui.setWidget(PLAN_BADGE_KEY, undefined)
  })
}

/** Plan 激活时注入的提醒（openode plan.txt 同款思路）。 */
export const PLAN_REMINDER = `<system-reminder>
# Plan Mode - System Reminder

Prohibit any file/system modifications; only allow read/inspection. And since the user currently does not require execution, you must not make any edits or changes.

Not having exited plan mode means the plan is not confirmed

---

## Important

This constraint is absolutely prioritized, with zero exceptions.
</system-reminder>`

/** 非 Plan 模式每次请求临时注入的提醒，不写入模型历史。 */
export const NORMAL_MODE_REMINDER = `<system-reminder>
# Exited Plan Mode

You have exited plan mode. You can now make edits, run tools, and take actions. Ask first for anything else.
</system-reminder>`
