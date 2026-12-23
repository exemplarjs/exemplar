<?xml version="1.0"?>
<!-- xsl:number with a value: rounding, a node-set's first node, and values XSLT 1.0 writes as they are. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="text"/>
  <xsl:template match="/catalog">
    <xsl:number value="2.4"/><xsl:text> </xsl:text>
    <xsl:number value="2.5"/><xsl:text> </xsl:text>
    <xsl:number value="book/year" grouping-separator="," grouping-size="3"/><xsl:text> </xsl:text>
    <xsl:number value="book[5]/price"/><xsl:text> </xsl:text>
    <xsl:number value="-3"/><xsl:text> </xsl:text>
    <xsl:number value="0.2"/><xsl:text> </xsl:text>
    <xsl:number value="1 div 0"/><xsl:text> </xsl:text>
    <xsl:number value="count(book)" format="A"/><xsl:text> </xsl:text>
    <xsl:number value="3999" format="I"/><xsl:text> </xsl:text>
    <xsl:number value="27" format="a"/><xsl:text>&#10;</xsl:text>
  </xsl:template>
</xsl:stylesheet>
