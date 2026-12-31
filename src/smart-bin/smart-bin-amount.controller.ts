import { Auth } from '@common/decorators/auth.decorator';
import { SuccessResponse } from '@common/http';
import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SmartBinService } from './smart-bin.service';

@ApiTags('Smart Bin')
@Auth()
@Controller({
  path: 'smart-bin',
  version: '1',
})
export class SmartBinAmountController {
  constructor(private readonly smartBinService: SmartBinService) {}

  @Get('amount')
  async getSmartBinAmount() {
    return new SuccessResponse(
      'Smart Bin amount retrieved successfully',
      await this.smartBinService.getSmartBinAmount(),
    );
  }
}
