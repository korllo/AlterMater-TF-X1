const char *WD_SHORT(int i) {
  static const char *values[] = {"一", "二", "三", "四", "五", "六", "日"};
  return values[i];
}
const char *WD_FULL(int i) {
  static const char *values[] = {"周一", "周二", "周三", "周四", "周五", "周六", "周日"};
  return values[i];
}
const char *MON_NAME(int i) {
  static const char *values[] = {"1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"};
  return values[i - 1];
}
const char *LS(const char *key, const char *fallback) {
  static const std::map<std::string,const char *> values = {{"idle", "待机"}, {"thinking", "思考中"}, {"writing", "编写中"}, {"running", "运行中"}, {"done", "已完成"}, {"error", "出错了"}, {"confirm", "等待确认"}, {"off", "已息屏"}};
  auto it = values.find(key);
  return it == values.end() ? fallback : it->second;
}
const char *LL(const char *key, const char *fallback) {
  static const std::map<std::string,const char *> values = {{"waiting_task", "等待任务"}, {"no_todo", "暂无待办"}, {"no_wifi", "未连接 WiFi"}, {"long_press_hint", "长按触摸键进入配网"}, {"online", "在线"}, {"offline", "离线"}, {"focus", "专注"}, {"paused", "已暂停"}, {"not_started", "未开始"}, {"running_timer", "计时中"}, {"open_todos", "{n} 项未完成"}, {"today", "今天"}, {"alarm", "闹钟"}, {"humidity", "湿度"}, {"market_empty", "暂无行情"}, {"market_warming", "采样中"}};
  auto it = values.find(key);
  return it == values.end() ? fallback : it->second;
}
