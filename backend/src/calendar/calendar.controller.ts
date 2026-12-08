import {
  Controller,
  Body,
  Post,
  Get,
  Patch,
  Param,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CalendarService } from './calendar.service';

@ApiTags('Calendar')
@ApiBearerAuth()
@Controller('calendar')
@UseGuards(JwtAuthGuard)
export class CalendarController {
  constructor(private readonly calendarService: CalendarService) {}

  @ApiOperation({ summary: 'Generate calendar events for a farmer crop' })
  @ApiParam({ name: 'farmerCropId', description: 'ID of the farmer crop', example: '3' })
  @Post('generate/:farmerCropId')
  async generate(@Param('farmerCropId') farmerCropId: string, @Req() req: any) {
    const result = await this.calendarService.generate(farmerCropId, req.user.id);
    return {
      message: result.message,
      data: {
        eventsGenerated: result.count,
      },
    };
  }

  @ApiOperation({ summary: 'List calendar events for the signed-in farmer’s active crop cycles' })
  @Get()
  async findAll(@Req() req: any) {
    const events = await this.calendarService.findAll(req.user.id);
    return { data: events, count: events.length };
  }

  @ApiOperation({ summary: 'List calendar events' })
  @Get('events')
  async findAllEvents(@Req() req: any) {
    const events = await this.calendarService.findAll(req.user.id);
    return {
      data: events,
      count: events.length,
    };
  }

  @ApiOperation({ summary: 'List calendar events for a specific crop cycle, including its history' })
  @Get('crop-cycles/:farmerCropId/events')
  async findCropCycleEvents(@Param('farmerCropId') farmerCropId: string, @Req() req: any) {
    const events = await this.calendarService.findForCropCycle(farmerCropId, req.user.id);
    return { data: events, count: events.length };
  }

  @ApiOperation({ summary: 'List immutable crop-calendar revisions and their change evidence' })
  @Get('crop-cycles/:farmerCropId/revisions')
  async findCropCycleRevisions(@Param('farmerCropId') farmerCropId: string, @Req() req: any) {
    const revisions = await this.calendarService.findRevisions(farmerCropId, req.user.id);
    return { data: revisions, count: revisions.length };
  }

  @ApiOperation({ summary: 'Get specific calendar event' })
  @ApiParam({ name: 'id', description: 'ID of the calendar event', example: '3' })
  @Get('events/:id')
  async findOneEvent(@Param('id') id: string, @Req() req: any) {
    const event = await this.calendarService.findOne(id, req.user.id);
    return {
      data: event,
    };
  }

  @ApiOperation({ summary: 'Complete a specific calendar event' })
  @ApiParam({ name: 'id', description: 'ID of the calendar event', example: '3' })
  @Patch('events/:id/complete')
  async completeEvent(@Param('id') id: string, @Req() req: any, @Body() body?: { evidenceNote?: string }) {
    const event = await this.calendarService.complete(id, req.user.id, body?.evidenceNote);
    return {
      message: 'Event marked as completed',
      data: event,
    };
  }

  @ApiOperation({ summary: 'Reschedule a pending calendar event' })
  @Patch('events/:id/reschedule')
  async rescheduleEvent(@Param('id') id: string, @Req() req: any, @Body() body: { eventDate: string }) {
    return { data: await this.calendarService.reschedule(id, body.eventDate, req.user.id) };
  }

  @ApiOperation({ summary: 'Cancel a pending calendar event' })
  @Patch('events/:id/cancel')
  async cancelEvent(@Param('id') id: string, @Req() req: any) {
    return { data: await this.calendarService.cancel(id, req.user.id) };
  }
}
