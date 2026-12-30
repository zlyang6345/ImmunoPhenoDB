import React, { useCallback, useState, useEffect, memo, useMemo } from 'react'

  
import _ from 'underscore';
import Plotly from 'plotly.js-dist';
import CSS from 'csstype'

// import './css/plotly.css'
import PlotlyLoad from './PlotlyLoad';
import { BRAND, FONT_FAMILY } from '../theme';

// Look of every box: near-black outline and median, light grey fill (as the bar charts of the home page)
const BOX_STYLE = { marker: { color: '#1f1f1f' }, line: { color: '#1f1f1f', width: 1.5 }, fillcolor: '#e6e6e6' };

// Boxes of the background cells, next to the target's grey ones (only when the query has a background)
const BACKGROUND_BOX_STYLE = { ...BOX_STYLE, marker: { color: BRAND.blue }, line: { color: BRAND.blue, width: 1.5 }, fillcolor: '#d6e6fa' };

interface SummaryStatistics_antibodies {
    group: 'Target' | 'Background';
    idAntibody: string;
    mean: number;
    q1: number;
    median: number;
    q3: number;
    min: number;
    max: number;
  }
  

interface BoxplotProps_antibodies {
    data: SummaryStatistics_antibodies[];
}

const Boxplot_antibodies = memo(({ data }: BoxplotProps_antibodies) => {
    useEffect(() => {
      // One trace per group: Plotly then puts the two boxes of an antibody side by side
      const groups = (['Target', 'Background'] as const).filter((group) => data.some((item) => item.group === group));
      const plotData = groups.map((group) => {
        const rows = data.filter((item) => item.group === group);
        return {
          type: 'box',
          name: group,
          x: rows.map((item) => item.idAntibody), // Position on the x-axis
          q1: rows.map((item) => item.q1),
          median: rows.map((item) => item.median),
          q3: rows.map((item) => item.q3),
          lowerfence: rows.map((item) => item.min),
          upperfence: rows.map((item) => item.max),
          mean: rows.map((item) => item.mean),
          boxpoints: false, // Hide individual points
          hoverinfo: 'all',
          ...(group === 'Background' ? BACKGROUND_BOX_STYLE : BOX_STYLE),
        };
      });
      const hasBackground = groups.length > 1;
      const antibodyOrder = [...new Set(data.map((item) => item.idAntibody))];   // as in the results table
  
      const layout = {
        title: 'Antibodies Boxplot',
        xaxis: { 
          title: 'Antibody',
          type: 'category',
          categoryorder: 'array',
          categoryarray: antibodyOrder,
          automargin: true, 
        },
        yaxis: { 
          title: 'Normalized Values',
          automargin: true, 
        },
        autosize: true,   // width = the column (no fixed width: follows the screen)
        height: 700,
        boxmode: 'group',
        showlegend: hasBackground,   // the legend names the two groups
        legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom' },
        font: { family: FONT_FAMILY, color: BRAND.ink },
      };
  
      Plotly.newPlot('boxplot_antibodies', plotData as any, layout, { responsive: true });
    }, [data]);
  
    return <div id="boxplot_antibodies" style={{ width: '100%' }} />;
  });

interface SummaryStatistics_celltypes {
    idCL: string;
    mean: number;
    q1: number;
    median: number;
    q3: number;
    min: number;
    max: number;
  }
  

interface BoxplotProps_celltypes {
    data: SummaryStatistics_celltypes[];
}

const Boxplot_celltypes = memo(({ data }: BoxplotProps_celltypes) => {
    useEffect(() => {
      const plotData = data.map((item) => ({
        type: 'box',
        name: item.idCL,
        x: [item.idCL], // Position on the x-axis
        q1: [item.q1],
        median: [item.median],
        q3: [item.q3],
        lowerfence: [item.min],
        upperfence: [item.max],
        mean: item.mean,
        boxpoints: false, // Hide individual points
        hoverinfo: 'all',
        ...BOX_STYLE,     // one colour for every box (the site's minimal style)
      }));
  
      const layout = {
        title: 'Cell Types Boxplot',
        xaxis: { 
          title: 'Cell Type',
          type: 'category',
          automargin: true, 
        },
        yaxis: { 
          title: 'Normalized Values',
          automargin: true, 
        },
        autosize: true,   // width = the column (no fixed width: follows the screen)
        height: 700,
        showlegend: false,   // every box has the same colour; the x axis names them
        font: { family: FONT_FAMILY, color: BRAND.ink },
      };
  
      Plotly.newPlot('boxplot_celltypes', plotData as any, layout, { responsive: true });
    }, [data]);
  
    return <div id="boxplot_celltypes" style={{ width: '100%' }} />;
  });



const ModelResultsPlot = ({radioValue,
                           modelPlotResults,
                           modelPlotIsLoading,
                           
                           modelPlotResultsDict,
                           modelAbKeys,
                           tableIndex,

                           emptyResultsError
                          }:
                          {radioValue: any,
                           modelPlotResults: any,
                           modelPlotIsLoading: any,
                           modelPlotResultsDict: any,
                           modelAbKeys: any,
                           tableIndex: any,

                           emptyResultsError: any
                          }) => {
//   let plotData: any = []
  
//   if (modelAbKeys.length > 0) {
//     const currentAntibody = modelAbKeys[tableIndex]
//     console.log("We're using antibody data. Current antibody:", currentAntibody)
//     plotData = modelPlotResultsDict[currentAntibody]
//     if (plotData == null) {
//         plotData = [] // If there were no results to begin with, but we kept modelAbKeys to display an error - set results to empty array
//     }
//     }
//   else {
//     console.log("We're using cell type data")
//     plotData = modelPlotResults
//   }
//   console.log("plotData for plot:", plotData)

const plotData = useMemo(() => {
    if (radioValue === "Antibodies" && !modelPlotIsLoading && modelPlotResultsDict.size > 0) {
      const currentAntibody = modelAbKeys[tableIndex];
    //   return modelPlotResultsDict[currentAntibody] || [];
      return modelPlotResultsDict.get(currentAntibody)
    } else if (radioValue === "Cell Types" && !modelPlotIsLoading && modelPlotResults.length > 0){
      return modelPlotResults
    } else {
      return [];
    }
  }, [modelAbKeys, tableIndex, modelPlotResultsDict, modelPlotResults]);


console.log("modelPlotResults:", modelPlotResults)
console.log("modelPlotResults.length:", modelPlotResults.length)
console.log("what's plotData:", plotData)

const plotData_comp = useMemo(() => {
    if (radioValue === "Antibodies"  && !modelPlotIsLoading && modelPlotResultsDict.size > 0) {
      console.log("triggered plot1?")

      return <Boxplot_celltypes data={plotData} />
    } else if (radioValue === "Cell Types" && !modelPlotIsLoading && modelPlotResults.length > 0) {
      console.log("triggered plot2? HOW")

      return <Boxplot_antibodies data={plotData} />
    } else if (modelPlotIsLoading) {
      return <PlotlyLoad />
    } else {
      return <b></b>
    }
  }, [modelAbKeys, tableIndex, modelPlotResultsDict, modelPlotResults, modelPlotIsLoading]);

  console.log(modelPlotIsLoading)
      
  return (
    <div>
      {/* <div>
        <Boxplot_antibodies data={plotData} />
      </div>
        
      <div>
       <Boxplot_celltypes data={plotData}/>
      </div> */}
      {plotData_comp}
        {/* {!modelPlotIsLoading && modelPlotResultsDict.size == 0 ? <Boxplot_celltypes data={plotData}/> : undefined} */}
    </div>
  )
}

export default ModelResultsPlot