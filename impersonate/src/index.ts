import { Context, Schema } from 'koishi'

export const name = 'impersonate'

export interface Config {
  /** 触发前缀，用于识别 bot 自身发送的指令 */
  prefix: string
  /** 是否启用调试日志 */
  debug: boolean
}

export const Config: Schema<Config> = Schema.object({
  prefix: Schema.string()
    .default('>')
    .description('触发前缀，bot 发送以此前缀开头的消息将被作为指令执行（必须在onebot端开启"上报自身消息"）'),
  debug: Schema.boolean()
    .default(false)
    .description('是否启用调试日志'),
})

export function apply(ctx: Context, config: Config) {
  const logger = ctx.logger('impersonate')

  // 用于标记已处理的消息 ID，避免无限循环
  const processedIds = new Set<string>()

  // 监听 message 事件（可以收到 bot 自己的消息）
  ctx.on('message', async (session) => {
    const msgKey = `${session.platform}:${session.channelId}:${session.messageId}`

    // 避免重复处理
    if (processedIds.has(msgKey)) return

    if (config.debug) {
      logger.info(`[请神上身] 收到消息: userId=${session.userId}, selfId=${session.selfId}, content="${session.content}"`)
    }

    // 检查是否是 bot 自身发送的消息
    if (session.userId !== session.selfId) return

    let content = session.content?.trim()
    if (!content) return

    // 处理 HTML 转义
    content = content
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")

    // 检查是否以指定前缀开头
    if (!content.startsWith(config.prefix)) {
      if (config.debug) {
        logger.info(`[请神上身] 跳过: 消息不以 "${config.prefix}" 开头`)
      }
      return
    }

    // 去掉前缀，获取实际指令内容
    const command = content.slice(config.prefix.length).trim()
    if (!command) return

    if (config.debug) {
      logger.info(`[请神上身] 准备处理: "${command}"`)
    }

    // 标记为已处理
    processedIds.add(msgKey)
    // 清理旧的记录，防止内存泄漏
    if (processedIds.size > 1000) {
      const first = processedIds.values().next().value
      if (first) processedIds.delete(first)
    }

    // 修改 session，伪装成普通用户消息
    const fakeUserId = `${session.selfId}`
    session.userId = fakeUserId
    session.content = command

    if (config.debug) {
      logger.info(`[请神上身] 伪装用户: ${fakeUserId}, 内容: "${command}"`)
    }

    // 手动调用中间件链
    // Koishi 的 _handleMessage 会检查 selfId === userId 并跳过
    // 我们需要手动调用中间件链
    try {
      // @ts-ignore - 访问内部 API
      const processor = ctx.root.$processor
      if (processor && processor._hooks) {
        // 获取所有注册的中间件
        const hooks = ctx.lifecycle.filterHooks(processor._hooks, session)

        let index = 0
        const next = async (): Promise<string | void> => {
          const hook = hooks[index++]
          if (!hook) return
          return await hook.callback(session, next)
        }

        const result = await next()
        if (result) {
          await session.send(result)
        }
        if (config.debug) {
          logger.info(`[请神上身] 中间件链执行完成`)
        }
      } else {
        logger.warn(`[请神上身] 无法获取 processor._hooks`)
      }
    } catch (error) {
      logger.error(`[请神上身] 执行失败: ${error}`)
    }
  })

  logger.info(`[请神上身] 插件已启用，前缀: "${config.prefix}"`)
}
