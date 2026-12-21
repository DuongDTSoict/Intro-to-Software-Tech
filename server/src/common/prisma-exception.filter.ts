import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** Chuyển lỗi Prisma phổ biến thành mã HTTP phù hợp thay vì trả 500 thô. */
@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientValidationError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('Prisma');

  catch(exception: Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientValidationError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof Prisma.PrismaClientValidationError) {
      return res.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Dữ liệu đầu vào không hợp lệ',
      });
    }

    // 1205: SQL Server chọn làm nạn nhân deadlock trong câu lệnh raw (lockRow) -> P2010; P2028: hết giờ transaction.
    const deadlockRaw = exception.code === 'P2010' && String((exception.meta as { code?: unknown } | undefined)?.code ?? '') === '1205';
    switch (deadlockRaw ? 'P2034' : exception.code) {
      case 'P2025':
        return res.status(HttpStatus.NOT_FOUND).json({
          statusCode: HttpStatus.NOT_FOUND,
          error: 'Not Found',
          message: 'Không tìm thấy bản ghi',
        });
      case 'P2002':
        return res.status(HttpStatus.CONFLICT).json({
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'Dữ liệu đã tồn tại',
        });
      case 'P2003':
        return res.status(HttpStatus.BAD_REQUEST).json({
          statusCode: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Dữ liệu liên kết không hợp lệ hoặc đang được sử dụng',
        });
      case 'P2000':
      case 'P2020':
        return res.status(HttpStatus.BAD_REQUEST).json({
          statusCode: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Giá trị vượt quá giới hạn cho phép',
        });
      case 'P2028':
      case 'P2034':
        return res.status(HttpStatus.CONFLICT).json({
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'Xung đột thao tác đồng thời, vui lòng thử lại',
        });
      default:
        this.log.error(`Unhandled Prisma error ${exception.code}: ${exception.message}`);
        return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          error: 'Internal Server Error',
          message: 'Lỗi xử lý dữ liệu',
        });
    }
  }
}
