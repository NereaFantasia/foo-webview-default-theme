import type { tagEditEn } from './tagEditEn.ts';

/** 标签编辑的中文文案 */
export const tagEditZhCN: Record<keyof typeof tagEditEn, string> = {
  'tagEdit.edit': '编辑标签',
  'tagEdit.addValue': '为 {name} 添加值',
  'tagEdit.removeField': '删除 {name}',
  'tagEdit.fieldName': '字段名',
  'tagEdit.addField': '添加字段',
  'tagEdit.badName': '字段名仅支持英文字母、数字与常用符号，不能包含等号',
  'tagEdit.cancel': '取消',
  'tagEdit.discard': '放弃改动',
  'tagEdit.save': '保存',
  'tagEdit.review': '核对 {count} 处改动',
  'tagEdit.reviewTitle': '保存标签改动',
  'tagEdit.field': '字段',
  'tagEdit.before': '修改前',
  'tagEdit.after': '修改后',
  'tagEdit.none': '无',
  'tagEdit.removed': '删除',
  'tagEdit.back': '继续编辑',
  'tagEdit.write': '写入文件',
  'tagEdit.saving': '正在写入文件',
  'tagEdit.saved': '标签已写入文件',
  'tagEdit.undo': '撤销',
  'tagEdit.undone': '已恢复为写入前的标签',
  'tagEdit.unread': '无法读取文件中的标签',
  'tagEdit.changed': '编辑期间文件的标签有变化，改动尚未写入。未修改的字段已更新，请重新核对。',
  'tagEdit.ascii':
    '改动未写入：修改 WAV 标签会使其中的中文、日文等文字变成问号。转换为 FLAC 后可以编辑',
  'tagEdit.failed': '部分字段未能按输入写入文件，这些改动仍保留在上方',
  'tagEdit.undoChanged': '写入后标签有变化，未撤销',
  'tagEdit.undoFailed': '未能将撤销结果写入文件',
};
