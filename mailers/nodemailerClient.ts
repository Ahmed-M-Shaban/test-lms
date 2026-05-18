import { env } from "@/config/env.js";
import nodeMailer, { type Transport, type TransportOptions } from "nodemailer";

const nodemailer = nodeMailer.createTransport({
  host: env.NODE_MAILER_HOST,
  port: Number(env.NODE_MAILER_PORT),
  secure: true,
  auth: {
    user: env.NODE_MAILER_USER,
    pass: env.NODE_MAILER_PASS,
  },
});

export default nodemailer;
