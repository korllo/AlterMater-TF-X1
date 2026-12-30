# -*- coding: utf-8 -*-
"""只发送注册及找回密码验证码。

凭据只从环境变量读，不落仓库、不写日志：
  ALTERMATER_SMTP_HOST   默认 smtp.qiye.aliyun.com
  ALTERMATER_SMTP_PORT   默认 465（SSL）
  ALTERMATER_SMTP_USER   cs@meenova.cn
  ALTERMATER_SMTP_PASS   ******
  ALTERMATER_SMTP_FROM   默认 = USER
"""

import os
import re
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

HOST = os.environ.get("ALTERMATER_SMTP_HOST", "smtp.qiye.aliyun.com")
PORT = int(os.environ.get("ALTERMATER_SMTP_PORT", "465"))
USER = os.environ.get("ALTERMATER_SMTP_USER", "")
PASS = os.environ.get("ALTERMATER_SMTP_PASS", "")
FROM = os.environ.get("ALTERMATER_SMTP_FROM") or USER
NAME = "AlterMater"


def configured():
    return bool(HOST and USER and PASS)


def _send(to, subject, text, html=None):
    if not configured():
        raise RuntimeError("SMTP 未配置")
    msg = EmailMessage()
    msg["From"] = formataddr((NAME, FROM))
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
    ctx = ssl.create_default_context()
    with smtplib.SMTP_SSL(HOST, PORT, timeout=15, context=ctx) as s:
        s.login(USER, PASS)
        s.send_message(msg)


def send_code(to, code, purpose, locale="en-US"):
    """Only registration and password reset can create outgoing mail."""
    if purpose not in ("register", "reset") or not isinstance(code, str) or not re.fullmatch(r"[0-9]{6}", code):
        raise ValueError("Invalid verification request.")
    _send(to, *_code_mail(code, 10, locale))


def _code_mail(code, minutes, locale):
    """验证码邮件内容。"""
    if locale.startswith("en"):
        subject = "Your AlterMater verification code"
        text = ("Your verification code is %s\n\nIt expires in %d minutes. "
                "If you didn't request this, ignore this email.\n\n— AlterMater"
                % (code, minutes))
        return subject, text, None
    subject = "AlterMater 验证码"
    text = ("你的验证码是 %s\n\n%d 分钟内有效。如果不是你本人操作，忽略此邮件即可。\n\n—— AlterMater"
            % (code, minutes))
    html = ("<div style=\"font:15px/1.7 -apple-system,'PingFang SC',sans-serif;color:#1d1d1f\">"
            "<p>你的验证码是</p>"
            "<p style=\"font-size:34px;letter-spacing:8px;font-weight:600;margin:12px 0\">%s</p>"
            "<p style=\"color:#6e6e73\">%d 分钟内有效。如果不是你本人操作，忽略此邮件即可。</p>"
            "<p style=\"color:#a1a1a6;font-size:12px;margin-top:24px\">AlterMater · 小屏</p></div>"
            % (code, minutes))
    return subject, text, html
