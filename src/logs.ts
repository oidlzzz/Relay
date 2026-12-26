import type { Lang } from './common'

// Persist one stable log per event; change the presentation, not the stored audit trail.
const strings: Record<string, string> = {
  'Wait for running and queued tasks to finish before stopping Relay.':
    '请等待运行中和排队中的任务完成后，再停止服务。',
  'Sample task': '示例任务',
  'Local processing started': '本地处理已启动',
  'Example interruption': '示例中的中断',
  'Example interruption. Retry to run this task locally.': '示例任务已中断，点击重试即可在本地重新执行。',
  'Result saved': '已保存结果',
  'Scheduled for a later run.': '已安排定时任务。',
  'Waiting for approval.': '正在等待审批。',
  'Task queued.': '任务已入队。',
  'Approved and queued.': '审批通过，任务已入队。',
  'Cancelled by user.': '用户取消了任务。',
  'Scheduled time reached. Waiting for approval.': '已到计划时间，正在等待审批。',
  'Scheduled time reached. Task queued.': '已到计划时间，任务已入队。',
  'Task completed.': '任务已完成。',
  'The server stopped during this run. Retry to start a new attempt.': '执行时服务中断。请点击重试。',
  'Checked list markers, action words, and completion flags.': '已识别清单标记、行动项和完成状态。',
  'Counted terms and filtered common words.': '已统计词频，过滤常用词。',
  'Ranked sentences by recurring terms.': '已根据关键词筛选重点句子。',
  'Reading the source text locally.': '正在本地读取原文。',
  'Formatting the result.': '正在整理输出。',
  'Requesting a response from the configured model.': '正在向配置的模型发送请求。',
  'Requesting a local tool plan from the model (1/2).': '正在请求模型选择本地工具（1/2）。',
  'Requesting the final answer from the model (2/2).': '正在请求模型生成最终结果（2/2）。',
  'Receiving model output.': '正在接收模型输出。',
  'The model stopped making progress. Check the connection and retry.': '模型输出超时。请检查连接后重试。',
  'Could not read the model response. Check the endpoint and connection.':
    '无法读取模型响应，请检查服务地址和连接。',
  'Invalid tool plan. Expected one to three distinct local text tools.':
    '模型计划无效。请选择 1 至 3 种不同的本地文本工具。',
  'Configure a model before running this task.': '执行前请先配置模型。',
  'This workspace holds 400 tasks. Remove older tasks to continue.':
    '工作区最多保存 400 项任务，请先删除旧任务。',
}
export function logText(text: string, l: Lang) {
  return l(
    text,
    strings[text] ??
      text
        .replace(/^Attempt (\d+) started\.$/, '已开始第 $1 次尝试。')
        .replace(/Retry awaiting approval for attempt (\d+)\./, '第 $1 次尝试正在等待审批。')
        .replace(/Retry queued for attempt (\d+)\./, '第 $1 次尝试已入队。')
        .replace(/^Selected local tools: /, '已选本地工具 · ')
        .replace(/^Running local tool: /, '正在运行本地工具 · '),
  )
}
