import {
  formatCommentBody,
  calculateAchievableSavings,
  formatEstimateSection,
  formatAnomaliesSection,
  formatDriftReport,
} from '../../src/formatter.js';
import {
  FinfocusReport,
  ActionConfiguration,
  ActualCostReport,
  Recommendation,
  EstimateReport,
} from '../../src/types.js';

describe('formatCommentBody', () => {
  const mockReport: FinfocusReport = {
    summary: {
      totalMonthly: 100.5,
      currency: 'USD',
      byProvider: { aws: 75.25, gcp: 25.25 },
    },
  };

  describe('Dashboard Summary', () => {
    it('should display 3-column dashboard summary table', () => {
      const result = formatCommentBody(mockReport);

      expect(result).toContain('💰 Monthly Cost');
      expect(result).toContain('📊 Budget Status');
      expect(result).toContain('💡 Potential Savings');
      expect(result).toContain('**$100.50** USD');
    });

    it('should show budget percentage in dashboard when budget configured', () => {
      const budgetStatus = {
        configured: true,
        amount: 200.0,
        currency: 'USD',
        period: 'monthly',
        spent: 100.5,
        remaining: 99.5,
        percentUsed: 50.25,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('**50%** used');
      expect(result).toContain('🟡'); // 50% shows yellow
    });

    it('should show green status when budget usage below 50%', () => {
      const budgetStatus = {
        configured: true,
        amount: 500.0,
        currency: 'USD',
        period: 'monthly',
        spent: 100.5,
        remaining: 399.5,
        percentUsed: 20.1,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('🟢');
      expect(result).toContain('**20%** used');
    });

    it('should show red status when budget usage 80-99%', () => {
      const budgetStatus = {
        configured: true,
        amount: 120.0,
        currency: 'USD',
        period: 'monthly',
        spent: 100.5,
        remaining: 19.5,
        percentUsed: 83.75,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('🔴');
      expect(result).toContain('**84%** used');
    });

    it('should show stop sign when budget exceeded', () => {
      const budgetStatus = {
        configured: true,
        amount: 80.0,
        currency: 'USD',
        period: 'monthly',
        spent: 100.5,
        remaining: -20.5,
        percentUsed: 125.625,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('⛔');
      expect(result).toContain('**126%** used');
    });

    it('should show potential savings in dashboard when recommendations available', () => {
      const recommendations = {
        summary: {
          total_savings: 23.21,
          currency: 'USD',
        },
        recommendations: [
          {
            resource_id: 'test-resource',
            description: 'Resize instance',
            estimated_savings: 23.21,
            currency: 'USD',
          },
        ],
      };

      const result = formatCommentBody(mockReport, undefined, { recommendations });

      expect(result).toContain('**$23.21**/mo');
    });

    it('should show dash when no budget or savings data', () => {
      const result = formatCommentBody(mockReport);

      // Budget column should show dash
      expect(result).toMatch(/📊 Budget Status.*\n.*\n.*—/);
      // Savings column should show dash
      expect(result).toMatch(/💡 Potential Savings.*\n.*\n.*—/);
    });
  });

  it('should format basic cost estimate without actual costs', () => {
    const result = formatCommentBody(mockReport);

    expect(result).toContain('## Cloud Cost Estimate');
    expect(result).toContain('Projected Monthly');
    expect(result).toContain('100.50 USD');
    // Multiple providers should show Cost by Provider section
    expect(result).toContain('Cost by Provider');
    expect(result).toContain('aws');
    expect(result).toContain('gcp');
  });

  it('should include actual costs when provided', () => {
    const actualReport: ActualCostReport = {
      total: 85.3,
      currency: 'USD',
      startDate: '2025-01-01',
      endDate: '2025-01-08',
      items: [
        { name: 'aws', cost: 65.1, currency: 'USD' },
        { name: 'gcp', cost: 20.2, currency: 'USD' },
      ],
    };

    const config: ActionConfiguration = {
      actualCostsPeriod: '7d',
      actualCostsGroupBy: 'provider',
    } as ActionConfiguration;

    const result = formatCommentBody(mockReport, config, { actualCosts: actualReport });

    expect(result).toContain('Actual (7d)');
    expect(result).toContain('85.30 USD');
    expect(result).toContain('Actual Costs');
    expect(result).toContain('2025-01-01 to 2025-01-08');
  });

  it('should not show actual costs section when total is 0', () => {
    const actualReport: ActualCostReport = {
      total: 0,
      currency: 'USD',
      startDate: '2025-01-01',
      endDate: '2025-01-08',
      items: [],
    };

    const result = formatCommentBody(mockReport, undefined, { actualCosts: actualReport });

    expect(result).not.toContain('Actual');
    expect(result).not.toContain('Actual Costs');
  });

  it('should handle cost differences correctly', () => {
    const reportWithDiff: FinfocusReport = {
      ...mockReport,
      diff: {
        monthly_cost_change: 15.25,
        percent_change: 15.0,
      },
    };

    const result = formatCommentBody(reportWithDiff);

    expect(result).toContain('📈 +15.25 USD');
    expect(result).toContain('15.00%');
  });

  it('should include resource breakdown when available', () => {
    const reportWithResources: FinfocusReport = {
      ...mockReport,
      resources: [
        {
          resourceType: 'aws:ec2/instance',
          resourceId: 'urn:pulumi:dev::infra::aws:ec2/instance:Instance$i-12345',
          currency: 'USD',
          monthly: 50.0,
          hourly: 0.07,
        },
        {
          resourceType: 'aws:s3/bucket',
          resourceId: 'urn:pulumi:dev::infra::aws:s3/bucket:Bucket$my-bucket',
          currency: 'USD',
          monthly: 25.25,
          hourly: 0.035,
        },
      ],
    };

    const result = formatCommentBody(reportWithResources);

    expect(result).toContain('Top Resources');
    expect(result).toContain('Instance');
    expect(result).toContain('Bucket');
    expect(result).toContain('50.00 USD');
    expect(result).toContain('25.25 USD');
  });

  it('should include sustainability impact section when enabled', () => {
    const sustainabilityReport = {
      totalCO2e: 125.5,
      totalCO2eDiff: 15.2,
      carbonIntensity: 2.95,
    };

    const config: ActionConfiguration = {
      includeSustainability: true,
      sustainabilityEquivalents: true,
    } as ActionConfiguration;

    const result = formatCommentBody(mockReport, config, { sustainability: sustainabilityReport });

    expect(result).toContain('Sustainability');
    expect(result).toContain('Carbon Footprint');
    expect(result).toContain('125.50 kgCO₂e/month');
    expect(result).toContain('Carbon Change');
    expect(result).toContain('+15.20 kgCO₂e/month');
    expect(result).toContain('Carbon Intensity');
    expect(result).toContain('2.95 gCO₂e/USD');
    expect(result).toContain('Environmental Equivalents');
    expect(result).toContain('68.45 trees');
    expect(result).toContain('313.75 miles');
  });

  it('should show signed negative Carbon Change for a decrease', () => {
    const sustainabilityReport = {
      totalCO2e: 80,
      totalCO2eDiff: -12.5,
      carbonIntensity: 1.5,
    };

    const config: ActionConfiguration = {
      includeSustainability: true,
      sustainabilityEquivalents: false,
    } as ActionConfiguration;

    const result = formatCommentBody(mockReport, config, { sustainability: sustainabilityReport });

    expect(result).toContain('Carbon Change');
    expect(result).toContain('-12.50 kgCO₂e/month');
  });

  it('should omit Carbon Change row when totalCO2eDiff is undefined', () => {
    const sustainabilityReport = {
      totalCO2e: 80,
      totalCO2eDiff: undefined,
      carbonIntensity: 1.5,
    };

    const config: ActionConfiguration = {
      includeSustainability: true,
      sustainabilityEquivalents: false,
    } as ActionConfiguration;

    const result = formatCommentBody(mockReport, config, { sustainability: sustainabilityReport });

    expect(result).toContain('Carbon Footprint');
    expect(result).not.toContain('Carbon Change');
  });

  describe('Budget Status Display', () => {
    it('should use GitHub alert syntax when budget is configured', () => {
      const budgetStatus = {
        configured: true,
        amount: 1000.0,
        currency: 'USD',
        period: 'monthly',
        spent: 850.0,
        remaining: 150.0,
        percentUsed: 85.0,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      // Should use GitHub alert syntax
      expect(result).toContain('[!');
      expect(result).toContain('Budget');
      expect(result).toContain('$1000.00/monthly');
      expect(result).toContain('$850.00');
      expect(result).toContain('85%');
    });

    it('should name the source and omit the period for a plugin budget', () => {
      const budgetStatus = {
        configured: true,
        amount: 200,
        currency: 'USD',
        spent: 150,
        remaining: 50,
        percentUsed: 75,
        source: 'from plugin: cloudzero',
        health: 'OK',
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('**Budget:** $200.00 (from plugin: cloudzero)');
      expect(result).toContain('**Plugin health:** OK');
      expect(result).not.toContain('/monthly');
    });

    it('should show progress bar with block characters', () => {
      const budgetStatus = {
        configured: true,
        amount: 1000.0,
        currency: 'USD',
        period: 'monthly',
        spent: 850.0,
        remaining: 150.0,
        percentUsed: 85.0,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      // Check for block characters in progress bar
      expect(result).toContain('▓'); // Filled blocks
      expect(result).toContain('░'); // Empty blocks
      expect(result).toContain('85%');
    });

    it('should show WARNING alert type when budget usage exceeds 80%', () => {
      const budgetStatus = {
        configured: true,
        amount: 1000.0,
        currency: 'USD',
        period: 'monthly',
        spent: 850.0,
        remaining: 150.0,
        percentUsed: 85.0,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('[!WARNING]');
      expect(result).toContain('Budget Warning');
    });

    it('should show CAUTION alert type when budget is exceeded', () => {
      const budgetStatus = {
        configured: true,
        amount: 1000.0,
        currency: 'USD',
        period: 'monthly',
        spent: 1050.0,
        remaining: -50.0,
        percentUsed: 105.0,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('[!CAUTION]');
      expect(result).toContain('Budget Exceeded');
    });

    it('should show NOTE alert type when budget usage is below 80%', () => {
      const budgetStatus = {
        configured: true,
        amount: 1000.0,
        currency: 'USD',
        period: 'monthly',
        spent: 500.0,
        remaining: 500.0,
        percentUsed: 50.0,
        alerts: [],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('[!NOTE]');
      expect(result).not.toContain('Budget Warning');
      expect(result).not.toContain('Budget Exceeded');
    });

    it('should not include budget alert section when budget is not configured', () => {
      const budgetStatus = {
        configured: false,
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      // Dashboard header "📊 Budget Status" will always be present, but no alert block
      expect(result).not.toContain('[!NOTE]');
      expect(result).not.toContain('[!WARNING]');
      expect(result).not.toContain('[!CAUTION]');
      // Dashboard should show dash for budget
      expect(result).toMatch(/📊 Budget Status.*\n.*\n.*—/);
    });

    it('should not include budget section when budgetStatus is undefined', () => {
      const result = formatCommentBody(mockReport);

      // No budget-related alert blocks
      expect(result).not.toMatch(/>\s*\[!/);
    });

    it('should include alerts when triggered', () => {
      const budgetStatus = {
        configured: true,
        amount: 1000.0,
        currency: 'USD',
        period: 'monthly',
        spent: 850.0,
        remaining: 150.0,
        percentUsed: 85.0,
        alerts: [
          { threshold: 80, type: 'actual', triggered: true },
          { threshold: 50, type: 'projected', triggered: false },
        ],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).toContain('Projected cost is at least 80% of the budget');
      expect(result).not.toContain('at least 50%');
      expect(result).toContain('**Projected:** $850.00 (85%)');
      expect(result).not.toContain('Spent');
      expect(result).not.toMatch(/forecast/i);
    });

    it('should not show alerts when none are triggered', () => {
      const budgetStatus = {
        configured: true,
        amount: 1000.0,
        currency: 'USD',
        period: 'monthly',
        spent: 400.0,
        remaining: 600.0,
        percentUsed: 40.0,
        alerts: [
          { threshold: 80, type: 'actual', triggered: false },
          { threshold: 50, type: 'projected', triggered: false },
        ],
      };

      const result = formatCommentBody(mockReport, undefined, { budget: budgetStatus });

      expect(result).not.toContain('Projected cost is at least');
    });
  });
});

describe('calculateAchievableSavings', () => {
  it('counts a recommendation without estimated_savings as zero, not NaN', () => {
    expect(
      calculateAchievableSavings([
        {
          resource_id: 'aws_instance.web',
          action_type: 'MODIFY',
          description: 'Upgrade at same or lower cost',
          currency: 'USD',
        } as Recommendation,
        {
          resource_id: 'aws_instance.web',
          action_type: 'MODIFY',
          description: 'Graviton',
          estimated_savings: 13.87,
          currency: 'USD',
        },
      ]),
    ).toBe(13.87);
  });

  it('should return 0 for empty recommendations array', () => {
    expect(calculateAchievableSavings([])).toBe(0);
  });

  it('should return 0 for undefined recommendations', () => {
    expect(calculateAchievableSavings(undefined as unknown as Recommendation[])).toBe(0);
  });

  it('should sum savings when all recommendations are for different resources', () => {
    const recommendations: Recommendation[] = [
      {
        resource_id: 'ec2-instance-1',
        action_type: 'RIGHTSIZING',
        description: 'Resize',
        estimated_savings: 50,
        currency: 'USD',
      },
      {
        resource_id: 'ebs-volume-1',
        action_type: 'DELETE',
        description: 'Delete unused',
        estimated_savings: 20,
        currency: 'USD',
      },
    ];

    expect(calculateAchievableSavings(recommendations)).toBe(70);
  });

  it('should take max savings when multiple options exist for same resource+action_type', () => {
    // Same resource, same action type = mutually exclusive options
    const recommendations: Recommendation[] = [
      {
        resource_id: 'ec2-instance-1',
        action_type: 'RIGHTSIZING',
        description: 'Resize to medium',
        estimated_savings: 50,
        currency: 'USD',
      },
      {
        resource_id: 'ec2-instance-1',
        action_type: 'RIGHTSIZING',
        description: 'Resize to small',
        estimated_savings: 80,
        currency: 'USD',
      },
    ];

    // Should be max(50, 80) = 80, not 50 + 80 = 130
    expect(calculateAchievableSavings(recommendations)).toBe(80);
  });

  it('should handle mixed scenarios correctly (issue example)', () => {
    // Example from the GitHub issue:
    // EC2 has two RIGHTSIZING options (mutually exclusive): $50 and $80
    // EBS has one DELETE option: $20
    // Wrong calculation: $50 + $80 + $20 = $150
    // Correct calculation: max($50, $80) + $20 = $100
    const recommendations: Recommendation[] = [
      {
        resource_id: 'ec2-instance-1',
        action_type: 'RIGHTSIZING',
        description: 'Resize large → medium',
        estimated_savings: 50,
        currency: 'USD',
      },
      {
        resource_id: 'ec2-instance-1',
        action_type: 'RIGHTSIZING',
        description: 'Resize large → small',
        estimated_savings: 80,
        currency: 'USD',
      },
      {
        resource_id: 'ebs-volume-unused',
        action_type: 'DELETE',
        description: 'Remove unused EBS volume',
        estimated_savings: 20,
        currency: 'USD',
      },
    ];

    expect(calculateAchievableSavings(recommendations)).toBe(100);
  });

  it('should allow same resource with different action types to sum', () => {
    // Same resource, different action types = NOT mutually exclusive
    const recommendations: Recommendation[] = [
      {
        resource_id: 'ec2-instance-1',
        action_type: 'RIGHTSIZING',
        description: 'Resize to small',
        estimated_savings: 50,
        currency: 'USD',
      },
      {
        resource_id: 'ec2-instance-1',
        action_type: 'SCHEDULING',
        description: 'Stop during off-hours',
        estimated_savings: 30,
        currency: 'USD',
      },
    ];

    // Different action types should sum: 50 + 30 = 80
    expect(calculateAchievableSavings(recommendations)).toBe(80);
  });

  it('should handle multiple groups with multiple options each', () => {
    const recommendations: Recommendation[] = [
      // Group 1: ec2-1 + RIGHTSIZING (3 options)
      {
        resource_id: 'ec2-1',
        action_type: 'RIGHTSIZING',
        description: 'Option A',
        estimated_savings: 10,
        currency: 'USD',
      },
      {
        resource_id: 'ec2-1',
        action_type: 'RIGHTSIZING',
        description: 'Option B',
        estimated_savings: 25,
        currency: 'USD',
      },
      {
        resource_id: 'ec2-1',
        action_type: 'RIGHTSIZING',
        description: 'Option C',
        estimated_savings: 15,
        currency: 'USD',
      },
      // Group 2: rds-1 + RIGHTSIZING (2 options)
      {
        resource_id: 'rds-1',
        action_type: 'RIGHTSIZING',
        description: 'Option A',
        estimated_savings: 100,
        currency: 'USD',
      },
      {
        resource_id: 'rds-1',
        action_type: 'RIGHTSIZING',
        description: 'Option B',
        estimated_savings: 75,
        currency: 'USD',
      },
      // Group 3: ebs-1 + DELETE (1 option)
      {
        resource_id: 'ebs-1',
        action_type: 'DELETE',
        description: 'Delete',
        estimated_savings: 5,
        currency: 'USD',
      },
    ];

    // max(10,25,15) + max(100,75) + 5 = 25 + 100 + 5 = 130
    expect(calculateAchievableSavings(recommendations)).toBe(130);
  });
});

describe('Dashboard Achievable Savings', () => {
  const mockReport: FinfocusReport = {
    summary: {
      totalMonthly: 100.5,
      totalHourly: 0.14,
      currency: 'USD',
    },
  };

  it('should show achievable savings (max per group) in dashboard, not raw total', () => {
    // Issue example: raw total would be $150, achievable is $100
    const recommendations = {
      summary: {
        total_count: 3,
        total_savings: 150, // Raw sum: 50 + 80 + 20
        currency: 'USD',
        count_by_action_type: { RIGHTSIZING: 2, DELETE: 1 },
      },
      recommendations: [
        {
          resource_id: 'ec2-instance-1',
          action_type: 'RIGHTSIZING',
          description: 'Resize to medium',
          estimated_savings: 50,
          currency: 'USD',
        },
        {
          resource_id: 'ec2-instance-1',
          action_type: 'RIGHTSIZING',
          description: 'Resize to small',
          estimated_savings: 80,
          currency: 'USD',
        },
        {
          resource_id: 'ebs-volume-unused',
          action_type: 'DELETE',
          description: 'Remove unused',
          estimated_savings: 20,
          currency: 'USD',
        },
      ],
    };

    const result = formatCommentBody(mockReport, undefined, { recommendations });

    // Dashboard should show achievable savings ($100), not raw total ($150)
    expect(result).toContain('**$100.00**/mo');
    expect(result).toContain('Save up to <strong>100.00 USD/mo</strong>');
    expect(result).not.toContain('150.00');
  });

  it('should show same value when no mutually exclusive options exist', () => {
    const recommendations = {
      summary: {
        total_count: 2,
        total_savings: 70, // 50 + 20, no mutually exclusive options
        currency: 'USD',
        count_by_action_type: { RIGHTSIZING: 1, DELETE: 1 },
      },
      recommendations: [
        {
          resource_id: 'ec2-instance-1',
          action_type: 'RIGHTSIZING',
          description: 'Resize',
          estimated_savings: 50,
          currency: 'USD',
        },
        {
          resource_id: 'ebs-volume-unused',
          action_type: 'DELETE',
          description: 'Remove unused',
          estimated_savings: 20,
          currency: 'USD',
        },
      ],
    };

    const result = formatCommentBody(mockReport, undefined, { recommendations });

    // Both dashboard and recommendations section should show $70
    expect(result).toContain('**$70.00**/mo');
    expect(result).toContain('Save up to <strong>70.00 USD/mo</strong>');
  });
});

describe('Savings figure consistency (finfocus-demo PR 1)', () => {
  const rec = (resource_id: string, estimated_savings: number) => ({
    resource_id,
    action_type: 'RIGHTSIZING',
    description: 'Resize',
    estimated_savings,
    currency: 'USD',
  });
  const recommendations = {
    summary: {
      total_count: 5,
      total_savings: 26.72,
      currency: 'USD',
      count_by_action_type: { RIGHTSIZING: 5 },
    },
    recommendations: [
      rec('demo-instance', 0.73),
      rec('demo-instance', 1.46),
      rec('legacy-instance', 7.01),
      rec('demo-instance-large', 5.84),
      rec('demo-instance-large', 11.68),
    ],
  };

  it('shows 20.15 in both the header and the details summary', () => {
    const result = formatCommentBody(
      { summary: { totalMonthly: 137.67, totalHourly: 0.19, currency: 'USD' } },
      undefined,
      { recommendations },
    );
    expect(result).toContain('**$20.15**/mo');
    expect(result).toContain('Save up to <strong>20.15 USD/mo</strong>');
    expect(result).not.toContain('26.72');
  });
});

describe('formatEstimateSection', () => {
  const estimateReport: EstimateReport = {
    resource: {
      type: 'aws:ec2/instance:Instance',
      id: 'estimate-resource',
      provider: 'aws',
      properties: { region: 'us-east-1' },
    },
    baseline: {
      resourceType: 'aws:ec2/instance:Instance',
      resourceId: 'estimate-resource',
      adapter: '',
      currency: 'USD',
      monthly: 0,
      hourly: 0,
      notes: '',
    },
    modified: {
      resourceType: 'aws:ec2/instance:Instance',
      resourceId: 'estimate-resource',
      adapter: '',
      currency: 'USD',
      monthly: 70.08,
      hourly: 0.096,
      notes: '',
    },
    totalChange: 70.08,
    deltas: [
      { property: 'instanceType', originalValue: '', newValue: 'm5.large', costChange: 70.08 },
    ],
  };

  it('should render the What-If Cost Estimate section with table and total change', () => {
    const result = formatEstimateSection(estimateReport);

    expect(result).toContain('What-If Cost Estimate');
    expect(result).toContain('aws:ec2/instance:Instance');
    expect(result).toContain('**Provider:** `aws`');
    expect(result).toContain('**Region:** `us-east-1`');
    expect(result).toContain('| Metric | Estimated |');
    expect(result).not.toContain('Baseline');
    expect(result).not.toContain('$0.00');
    expect(result).toContain('$70.08');
    expect(result).not.toContain('Total Change');
  });

  it('should render the deltas table without an original column', () => {
    const result = formatEstimateSection(estimateReport);

    expect(result).toContain('| Property | Value | Monthly Cost |');
    expect(result).toContain('| instanceType | m5.large | +$70.08 |');
    expect(result).not.toContain('Original');
  });

  it('keeps the baseline layout when the estimate has an original resource', () => {
    const compared: EstimateReport = {
      ...estimateReport,
      baseline: { ...estimateReport.baseline, monthly: 60, hourly: 0.0822 },
      totalChange: 10.08,
      deltas: [
        {
          property: 'instanceType',
          originalValue: 'm5.large',
          newValue: 'm5.xlarge',
          costChange: 10.08,
        },
      ],
    };

    const result = formatEstimateSection(compared);

    expect(result).toContain('| Metric | Baseline | Modified |');
    expect(result).toContain('**Total Change:** +$10.08 USD/month');
    expect(result).toContain('| instanceType | m5.large | m5.xlarge | +$10.08 |');
  });

  it('should omit the deltas table when there are no deltas', () => {
    const noDeltas: EstimateReport = { ...estimateReport, deltas: [], totalChange: 0 };

    const result = formatEstimateSection(noDeltas);

    expect(result).not.toContain('| Property |');
    expect(result).not.toContain('Total Change');
    expect(result).toContain('| Metric | Estimated |');
  });
});

describe('formatCommentBody with estimate report', () => {
  const mockReport: FinfocusReport = {
    summary: { totalMonthly: 100.5, currency: 'USD' },
  };

  const estimateReport: EstimateReport = {
    resource: {
      type: 'aws:ec2/instance:Instance',
      id: 'estimate-resource',
      provider: 'aws',
      properties: { region: 'us-east-1' },
    },
    baseline: {
      resourceType: 'aws:ec2/instance:Instance',
      resourceId: 'estimate-resource',
      adapter: '',
      currency: 'USD',
      monthly: 0,
      hourly: 0,
    },
    modified: {
      resourceType: 'aws:ec2/instance:Instance',
      resourceId: 'estimate-resource',
      adapter: '',
      currency: 'USD',
      monthly: 70.08,
      hourly: 0.096,
    },
    totalChange: 70.08,
    deltas: [
      { property: 'instanceType', originalValue: '', newValue: 'm5.large', costChange: 70.08 },
    ],
  };

  it('should include the estimate section after the recommendations section', () => {
    const recommendations = {
      summary: { total_count: 1, total_savings: 50, currency: 'USD', count_by_action_type: {} },
      recommendations: [
        {
          resource_id: 'ec2-instance-1',
          action_type: 'RIGHTSIZING',
          description: 'Resize',
          estimated_savings: 50,
          currency: 'USD',
        },
      ],
    };

    const result = formatCommentBody(mockReport, undefined, {
      recommendations,
      estimate: estimateReport,
    });

    expect(result).toContain('What-If Cost Estimate');
    const recommendationsIndex = result.indexOf('Optimization Opportunities');
    const estimateIndex = result.indexOf('What-If Cost Estimate');
    expect(recommendationsIndex).toBeGreaterThanOrEqual(0);
    expect(estimateIndex).toBeGreaterThan(recommendationsIndex);
  });

  it('should not include the estimate section when no report is provided', () => {
    const result = formatCommentBody(mockReport);

    expect(result).not.toContain('What-If Cost Estimate');
  });
});

describe('Unpriced Resources', () => {
  const mockReport: FinfocusReport = {
    summary: {
      totalMonthly: 7.592,
      currency: 'USD',
    },
  };

  it('should render unpriced resources section when errors present', () => {
    const reportWithErrors: FinfocusReport = {
      ...mockReport,
      errors: [
        {
          resourceType: 'aws:s3/bucket:Bucket',
          resourceId: 'urn:pulumi:dev::my-app::aws:s3/bucket:Bucket::static-assets',
          pluginName: 'finfocus-plugin-aws-public',
          message: 'plugin call failed: no cost data available',
        },
        {
          resourceType: 'aws:rds/instance:Instance',
          resourceId: 'urn:pulumi:dev::my-app::aws:rds/instance:Instance::database',
          pluginName: 'finfocus-plugin-aws-public',
          message: 'plugin call failed: no cost data available',
        },
      ],
    };

    const result = formatCommentBody(reportWithErrors);

    expect(result).toContain('Resources Not Priced');
    expect(result).toContain('aws:s3/bucket:Bucket');
    expect(result).toContain('aws:rds/instance:Instance');
    expect(result).toContain('static-assets');
    expect(result).toContain('database');
    expect(result).toContain('finfocus-plugin-aws-public');
    expect(result).toContain('not included in the cost total above');
  });

  it('should not render unpriced resources section when errors is empty', () => {
    const reportWithNoErrors: FinfocusReport = {
      ...mockReport,
      errors: [],
    };

    const result = formatCommentBody(reportWithNoErrors);

    expect(result).not.toContain('Resources Not Priced');
  });

  it('should not render unpriced resources section when errors is null', () => {
    const reportWithNullErrors: FinfocusReport = {
      ...mockReport,
      errors: null,
    };

    const result = formatCommentBody(reportWithNullErrors);

    expect(result).not.toContain('Resources Not Priced');
  });

  it('should not render unpriced resources section when errors is undefined', () => {
    const reportWithoutErrors: FinfocusReport = {
      ...mockReport,
    };

    const result = formatCommentBody(reportWithoutErrors);

    expect(result).not.toContain('Resources Not Priced');
  });

  it('should truncate and show count when more than 20 errors', () => {
    const manyErrors = Array.from({ length: 25 }, (_, i) => ({
      resourceType: `aws:s3/bucket:Bucket`,
      resourceId: `urn:pulumi:dev::my-app::aws:s3/bucket:Bucket::bucket-${i}`,
      pluginName: 'finfocus-plugin-aws-public',
      message: 'plugin call failed: no cost data available',
    }));

    const reportWithManyErrors: FinfocusReport = {
      ...mockReport,
      errors: manyErrors,
    };

    const result = formatCommentBody(reportWithManyErrors);

    expect(result).toContain('Resources Not Priced');
    expect(result).toContain('(25 resources)');
    expect(result).toContain('and 5 more');
  });

  it('should show singular resource label when 1 error', () => {
    const reportWithOneError: FinfocusReport = {
      ...mockReport,
      errors: [
        {
          resourceType: 'aws:s3/bucket:Bucket',
          resourceId: 'urn:pulumi:dev::my-app::aws:s3/bucket:Bucket::single',
          pluginName: 'finfocus-plugin-aws-public',
          message: 'no cost data available',
        },
      ],
    };

    const result = formatCommentBody(reportWithOneError);

    expect(result).toContain('(1 resource)');
  });

  it('should show plural resource label when multiple errors', () => {
    const reportWithMultipleErrors: FinfocusReport = {
      ...mockReport,
      errors: [
        {
          resourceType: 'aws:s3/bucket:Bucket',
          resourceId: 'urn:pulumi:dev::my-app::aws:s3/bucket:Bucket::bucket1',
          pluginName: 'finfocus-plugin-aws-public',
          message: 'error',
        },
        {
          resourceType: 'aws:rds/instance:Instance',
          resourceId: 'urn:pulumi:dev::my-app::aws:rds/instance:Instance::db',
          pluginName: 'finfocus-plugin-aws-public',
          message: 'error',
        },
      ],
    };

    const result = formatCommentBody(reportWithMultipleErrors);

    expect(result).toContain('(2 resources)');
  });

  it('should produce byte-identical output with and without errors when errors is undefined', () => {
    const reportNoErrors1: FinfocusReport = mockReport;
    const reportNoErrors2: FinfocusReport = { ...mockReport };

    const result1 = formatCommentBody(reportNoErrors1);
    const result2 = formatCommentBody(reportNoErrors2);

    expect(result1).toBe(result2);
    expect(result1).not.toContain('Resources Not Priced');
  });
});

describe('mixed currency savings', () => {
  const report: FinfocusReport = {
    summary: { totalMonthly: 100, totalHourly: 0.14, currency: 'USD' },
  };
  const rec = (
    resource_id: string,
    estimated_savings: number,
    currency: string,
  ): Recommendation => ({
    resource_id,
    action_type: 'RIGHTSIZING',
    description: `Resize ${resource_id}`,
    estimated_savings,
    currency,
  });

  it('returns undefined when more than one distinct currency is present', () => {
    expect(
      calculateAchievableSavings([rec('a', 100, 'USD'), rec('b', 100, 'EUR')]),
    ).toBeUndefined();
  });

  it('sums normally when every recommendation shares one currency', () => {
    expect(calculateAchievableSavings([rec('a', 100, 'EUR'), rec('b', 50, 'EUR')])).toBe(150);
  });

  it('ignores empty currencies when deciding whether currencies are mixed', () => {
    expect(calculateAchievableSavings([rec('a', 100, 'USD'), rec('b', 50, '')])).toBe(150);
  });

  it('renders an em dash and a count with no number for mixed currencies', () => {
    const recommendations = {
      summary: {
        total_count: 2,
        total_savings: 200,
        currency: 'USD',
        count_by_action_type: { RIGHTSIZING: 2 },
      },
      recommendations: [rec('a', 100, 'USD'), rec('b', 100, 'EUR')],
    };
    const result = formatCommentBody(report, undefined, { recommendations });
    expect(result).toContain('| **$100.00** USD | — | — |');
    expect(result).toContain('2 recommendations (mixed currencies)');
    expect(result).not.toContain('Save up to');
    expect(result).not.toContain('200.00');
  });

  it('keeps the numeric summary for a single currency', () => {
    const recommendations = {
      summary: {
        total_count: 2,
        total_savings: 150,
        currency: 'EUR',
        count_by_action_type: { RIGHTSIZING: 2 },
      },
      recommendations: [rec('a', 100, 'EUR'), rec('b', 50, 'EUR')],
    };
    const result = formatCommentBody(report, undefined, { recommendations });
    expect(result).toContain('Save up to <strong>150.00 EUR/mo</strong>');
    expect(result).not.toContain('mixed currencies');
  });
});

describe('beforeError cost diff notes', () => {
  it('marks Cost Diff as not exact with count for unpriced update beforeError', () => {
    const report: FinfocusReport = {
      summary: { totalMonthly: 200, totalHourly: 0.27, currency: 'USD' },
      diff: {
        totalBefore: 0,
        totalAfter: 200,
        totalDelta: 200,
        currency: 'USD',
        creates: 0,
        updates: 1,
        deletes: 0,
        unchanged: 0,
      },
      resources: [
        {
          resourceType: 'aws:rds/instance:Instance',
          resourceId: 'urn::db',
          adapter: 'aws-public',
          currency: 'USD',
          monthly: 200,
          hourly: 0.27,
          operation: 'update',
          beforeError: { code: 'NO_PRICE', message: 'old price unavailable' },
        },
      ],
    };

    const result = formatCommentBody(report);
    expect(result).toContain('| **Cost Diff** | 📈 +200.00 USD (not exact: 1 unpriced before) |');
  });

  it('notes missing savings for delete beforeError in Cost Diff', () => {
    const report: FinfocusReport = {
      summary: { totalMonthly: 50, totalHourly: 0.07, currency: 'USD' },
      diff: {
        totalBefore: 0,
        totalAfter: 50,
        totalDelta: 50,
        currency: 'USD',
        creates: 1,
        updates: 0,
        deletes: 1,
        unchanged: 0,
      },
      resources: [
        {
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'urn::web',
          adapter: 'aws-public',
          currency: 'USD',
          monthly: 50,
          hourly: 0.07,
          operation: 'create',
        },
        {
          resourceType: 'random:index/randomId:RandomId',
          resourceId: 'urn::rid',
          adapter: 'none',
          currency: 'USD',
          monthly: 0,
          hourly: 0,
          operation: 'delete',
          beforeError: { code: 'NO_PRICE', message: 'unsupported resource type' },
        },
      ],
    };

    const result = formatCommentBody(report);
    expect(result).toContain(
      '| **Cost Diff** | 📈 +50.00 USD (missing savings: 1 unpriced delete) |',
    );
  });

  it('leaves Cost Diff unchanged when no beforeError is present', () => {
    const report: FinfocusReport = {
      summary: { totalMonthly: 50, totalHourly: 0.07, currency: 'USD' },
      diff: {
        totalBefore: 0,
        totalAfter: 50,
        totalDelta: 50,
        currency: 'USD',
        creates: 1,
        updates: 0,
        deletes: 0,
        unchanged: 0,
      },
      resources: [
        {
          resourceType: 'aws:ec2/instance:Instance',
          resourceId: 'urn::web',
          adapter: 'aws-public',
          currency: 'USD',
          monthly: 50,
          hourly: 0.07,
          operation: 'create',
        },
      ],
    };

    const result = formatCommentBody(report);
    expect(result).toContain('| **Cost Diff** | 📈 +50.00 USD |');
  });
});

describe('formatCommentBody forecast section', () => {
  const report: FinfocusReport = {
    summary: { totalMonthly: 7.59, totalHourly: 0.01, currency: 'USD' },
  };

  it('renders CLI forecast points 0..months, source, budget, and collapsed warnings', () => {
    const result = formatCommentBody(report, {
      pulumiPlanJsonPath: 'plan.json',
      githubToken: '',
      finfocusVersion: 'latest',
      installPlugins: [],
      behaviorOnError: 'fail',
      postComment: false,
      threshold: null,
      analyzerMode: false,
      detailedComment: false,
      includeRecommendations: false,
      logLevel: 'error',
      debug: false,
      includeActualCosts: false,
      actualCostsPeriod: '7d',
      pulumiStateJsonPath: '',
      actualCostsGroupBy: 'provider',
      includeSustainability: false,
      utilizationRate: '1.0',
      sustainabilityEquivalents: false,
      failOnCarbonIncrease: null,
      forecast: {
        source: 'cli',
        months: 3,
        model: 'linear',
        growthRate: 0.1,
        projected: 9.87,
        currency: 'USD',
        cliModel: 'growth',
        points: [
          { time: '2026-12-01T00:00:00Z', value: 7.59 },
          { time: '2027-01-01T00:00:00Z', value: 8.35 },
          { time: '2027-02-01T00:00:00Z', value: 9.11 },
          { time: '2027-03-01T00:00:00Z', value: 9.87 },
        ],
        budget: { limit: 10, currency: 'USD', exceeded: false },
        warnings: ['plugin declined aws:s3/bucket:Bucket'],
      },
    });

    expect(result).toContain('### Cost forecast');
    expect(result).toContain('Source: `finfocus cost forecast` (growth).');
    expect(result).not.toContain('No historical cost series');
    expect(result).toContain('| 0 | 2026-12-01 | $7.59 USD |');
    expect(result).toContain('| 3 | 2027-03-01 | $9.87 USD |');
    expect(result).toContain('Budget: $10.00 USD.');
    expect(result).toContain('<details>');
    expect(result).toContain('<summary>Forecast warnings (1)</summary>');
    expect(result).toContain('- plugin declined aws:s3/bucket:Bucket');
  });

  it('renders fallback forecast holding the current total across months 0..months', () => {
    const result = formatCommentBody(report, {
      pulumiPlanJsonPath: 'plan.json',
      githubToken: '',
      finfocusVersion: 'latest',
      installPlugins: [],
      behaviorOnError: 'fail',
      postComment: false,
      threshold: null,
      analyzerMode: false,
      detailedComment: false,
      includeRecommendations: false,
      logLevel: 'error',
      debug: false,
      includeActualCosts: false,
      actualCostsPeriod: '7d',
      pulumiStateJsonPath: '',
      actualCostsGroupBy: 'provider',
      includeSustainability: false,
      utilizationRate: '1.0',
      sustainabilityEquivalents: false,
      failOnCarbonIncrease: null,
      forecast: {
        source: 'fallback',
        months: 2,
        model: 'linear',
        growthRate: 0,
        projected: 7.59,
        currency: 'USD',
        fallbackReason: 'finfocus < v0.4.5',
      },
    });

    expect(result).toContain('Source: held at the current total (finfocus < v0.4.5).');
    expect(result).toContain('| 0 | $7.59 USD |');
    expect(result).toContain('| 1 | $7.59 USD |');
    expect(result).toContain('| 2 | $7.59 USD |');
  });
});

describe('formatAnomaliesSection', () => {
  it('returns empty string when report is undefined', () => {
    expect(formatAnomaliesSection(undefined)).toBe('');
  });

  it('distinguishes empty anomalies from not run', () => {
    const section = formatAnomaliesSection({ considered: 7, anomalies: [] });
    expect(section).toContain('No anomalies among 7 resources');
    expect(section).toContain('10% run-rate drift');
    expect(section).toContain('robust z-score 3.5 over at least 14 days');
  });

  it('renders drift and robust-median rows with zero baseline as n/a', () => {
    const section = formatAnomaliesSection({
      considered: 4,
      anomalies: [
        {
          resource: 'urn:pulumi:dev::app::aws:ec2/instance:Instance::api',
          type: 'aws:ec2/instance:Instance',
          period: '2026-12',
          baseline: 100,
          observed: 150,
          deviation: 50,
          percentDrift: 50,
          severity: 'warning',
          method: 'drift',
          currency: 'USD',
        },
        {
          resource: 'urn:pulumi:dev::app::aws:s3/bucket:Bucket::logs',
          type: 'aws:s3/bucket:Bucket',
          period: '2026-12-20',
          baseline: 0,
          observed: 12.5,
          deviation: 12.5,
          severity: 'warning',
          method: 'robust-median',
          currency: 'USD',
        },
      ],
    });
    expect(section).toContain('| api | aws:ec2/instance:Instance | drift | 100.00 | 150.00 | 50.00 | +50.0% | USD | 2026-12 |');
    expect(section).toContain('| logs | aws:s3/bucket:Bucket | robust-median | 0.00 | 12.50 | 12.50 | n/a | USD | 2026-12-20 |');
  });

  it('escapes table separators in anomaly names', () => {
    const section = formatAnomaliesSection({
      considered: 1,
      anomalies: [
        {
          resource: 'urn:pulumi:dev::app::aws:s3/bucket:Bucket::a|b',
          type: 'aws:s3/bucket:Bucket',
          period: '2026-12',
          baseline: 1,
          observed: 2,
          deviation: 1,
          percentDrift: 100,
          severity: 'warning',
          method: 'drift',
          currency: 'USD',
        },
      ],
    });
    expect(section).toContain('| a\\|b | aws:s3/bucket:Bucket |');
  });

  it('caps rows according to maxRows and notes remaining count', () => {
    const anomalies = Array.from({ length: 4 }, (_, i) => ({
      resource: `urn:pulumi:dev::app::aws:ec2/instance:Instance::i-${i}`,
      type: 'aws:ec2/instance:Instance',
      period: '2026-12',
      baseline: 10,
      observed: 20,
      deviation: 10,
      percentDrift: 100,
      severity: 'warning',
      method: 'drift',
      currency: 'USD',
    }));
    const section = formatAnomaliesSection({ considered: 4, anomalies }, 2);
    expect(section).toContain('| i-0 |');
    expect(section).toContain('| i-1 |');
    expect(section).not.toContain('| i-2 |');
    expect(section).toContain('and 2 more');
  });
});

describe('formatDriftReport', () => {
  const meta = {
    key: 'prod',
    stack: 'prod',
    sha: 'abc1234',
    runUrl: 'https://github.com/owner/repo/actions/runs/123',
    runTime: '2026-12-21T06:17:00.000Z',
  };

  it('renders header metadata, state-only total, and omits PR diff rows', () => {
    const output = formatDriftReport(
      {
        stateOnly: {
          summary: {
            totalActualMTD: 45.2,
            projectedMonthly: 120.5,
            projectedDelta: 10,
            potentialSavings: 15,
            currency: 'USD',
          },
        },
      },
      meta,
      {
        summary: { totalMonthly: 120.5, totalHourly: 0.165, currency: 'USD' },
        diff: { monthly_cost_change: 10, percent_change: 9 },
      },
    );

    expect(output).toContain('## Scheduled Cost Drift Report');
    expect(output).toContain('**Key:** `prod`');
    expect(output).toContain('**Stack:** `prod`');
    expect(output).toContain('**Commit:** `abc1234`');
    expect(output).toContain('https://github.com/owner/repo/actions/runs/123');
    expect(output).toContain('2026-12-21T06:17:00.000Z');
    expect(output).toContain('120.50 USD');
    expect(output).toContain('45.20 USD');
    expect(output).not.toContain('Cost Diff');
    expect(output).not.toContain('% Change');
    expect(output).not.toContain('Monthly change');
  });

  it('renders anomalies and actual costs when provided', () => {
    const output = formatDriftReport(
      {
        actualCosts: {
          total: 52.34,
          currency: 'USD',
          startDate: '2026-12-01',
          endDate: '2026-12-21',
          items: [{ name: 'aws', cost: 52.34, currency: 'USD' }],
        },
        anomalies: {
          considered: 3,
          anomalies: [
            {
              resource: 'urn:pulumi:prod::app::aws:ec2/instance:Instance::api',
              type: 'aws:ec2/instance:Instance',
              period: '2026-12',
              baseline: 100,
              observed: 150,
              deviation: 50,
              percentDrift: 50,
              severity: 'warning',
              method: 'drift',
              currency: 'USD',
            },
          ],
        },
      },
      meta,
    );

    expect(output).toContain('Actual Costs');
    expect(output).toContain('52.34 USD');
    expect(output).toContain('Cost Anomalies');
    expect(output).toContain('| api |');
  });

  it('replaces anomalies section with one v0.5.4 gate line when unavailable', () => {
    const output = formatDriftReport(
      {},
      { ...meta, anomaliesUnavailableReason: 'Cost anomalies require finfocus v0.5.4 or later.' },
    );

    expect(output).toContain('### Cost Anomalies');
    expect(output).toContain('Cost anomalies require finfocus v0.5.4 or later.');
  });
});
